import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { openDb } from "../src/db/migrate.js";
import { loadConfig } from "../src/config.js";
import { generateAgentKeypair } from "../src/services/crypto/agent-keys.js";
import { generateToken, hashToken } from "../src/services/crypto/token-hash.js";
import { enqueueRingMessage } from "../src/services/queue/enqueue.js";
import { claimDelivery, ackDelivery } from "../src/services/queue/claim.js";
import { expirePendingDeliveries } from "../src/services/queue/expire.js";
import { decryptEnvelope } from "../src/services/crypto/envelope.js";
import { DeliveryStreamHub } from "../src/services/queue/stream.js";
import { agentEventsRoutes } from "../src/routes/agent-events.js";
import { ringIngestRoutes } from "../src/routes/ring-ingest.js";

function seed() {
  const db = openDb(":memory:");
  const config = loadConfig({
    DATABASE_URL: "file::memory:",
    TOKEN_PEPPER: "test-pepper",
    APP_ENCRYPTION_KEY: "app-key",
    MESSAGE_TTL_MINUTES: "60",
    DELETE_PAYLOAD_ON_CLAIM: "true"
  });
  const now = new Date().toISOString();
  const userId = "usr_test";
  db.prepare(`insert into users (id, email, password_hash, role, created_at) values (?, ?, ?, 'admin', ?)`).run(userId, "a@example.com", "hash", now);
  const ringToken = generateToken("ri_live");
  const agentToken = generateToken("ag_live");
  const keypair = generateAgentKeypair();
  db.prepare(`insert into rings (id, user_id, name, ingest_token_hash, created_at, revoked_at) values ('ring_test', ?, 'Ring', ?, ?, null)`)
    .run(userId, hashToken(ringToken, config.tokenPepper), now);
  db.prepare(`insert into agent_connectors (id, user_id, kind, name, token_hash, encryption_public_key, last_seen_at, created_at, revoked_at) values ('agt_test', ?, 'codex', 'Codex', ?, ?, null, ?, null)`)
    .run(userId, hashToken(agentToken, config.tokenPepper), keypair.publicKey, now);
  return { db, config, ringToken, agentToken, keypair, userId };
}

describe("gateway integration", () => {
  it("keeps transcripts out of SQLite, survives queue read, claims, decrypts, deletes, and acks", async () => {
    const { db, config, keypair } = seed();
    const hub = new DeliveryStreamHub();
    const result = await enqueueRingMessage(db, config, hub, { id: "ring_test", user_id: "usr_test", name: "Ring" }, {
      message_id: "pebble-msg-123",
      recorded_at: "2026-06-02T19:22:00.000Z",
      transcript: "Codex, fix the failing auth test",
      audio_url: null,
      metadata: { locale: "en-US" }
    });
    expect(result.ok).toBe(true);
    const dump = db.prepare(`
      select coalesce(group_concat(id || email || role || created_at), '') as text from users
      union all select coalesce(group_concat(id || name || created_at || coalesce(revoked_at,'')), '') from rings
      union all select coalesce(group_concat(id || source_message_id || message_hash || status), '') from ring_events
      union all select coalesce(group_concat(id || status || coalesce(encrypted_payload_json,'') || coalesce(encrypted_payload_deleted_at,'')), '') from agent_deliveries
      union all select coalesce(group_concat(event_type || status || coalesce(metadata_json,'')), '') from activity_events
    `).all() as Array<{ text: string }>;
    expect(dump.map((r) => r.text).join("\n")).not.toContain("fix the failing auth test");

    const deliveryId = result.deliveries[0].delivery_id;
    const claimed = claimDelivery(db, config, { id: "agt_test", user_id: "usr_test", kind: "codex", name: "Codex" }, deliveryId);
    expect(claimed.status).toBe(200);
    if (claimed.status !== 200) throw new Error("claim failed");
    expect(decryptEnvelope<any>(claimed.encrypted_payload, keypair.privateKey).transcript).toBe("Codex, fix the failing auth test");
    const row = db.prepare(`select encrypted_payload_json from agent_deliveries where id = ?`).get(deliveryId) as { encrypted_payload_json: string | null };
    expect(row.encrypted_payload_json).toBeNull();
    expect(ackDelivery(db, { id: "agt_test", user_id: "usr_test", kind: "codex", name: "Codex" }, deliveryId, "processed").status).toBe(200);
  });

  it("supports gateway-managed encryption when an agent has no public key", async () => {
    const { db, config } = seed();
    db.prepare(`update agent_connectors set encryption_public_key = '' where id = 'agt_test'`).run();
    const hub = new DeliveryStreamHub();
    const result = await enqueueRingMessage(db, config, hub, { id: "ring_test", user_id: "usr_test", name: "Ring" }, {
      message_id: "pebble-msg-no-key",
      recorded_at: "2026-06-02T19:30:00.000Z",
      transcript: "Codex, test gateway managed encryption",
      audio_url: null,
      metadata: { locale: "en-US" }
    });
    expect(result.ok).toBe(true);
    const stored = db.prepare(`select encrypted_payload_json from agent_deliveries where id = ?`)
      .get(result.deliveries[0].delivery_id) as { encrypted_payload_json: string };
    expect(stored.encrypted_payload_json).toContain("app-key-aes-256-gcm");
    expect(stored.encrypted_payload_json).not.toContain("gateway managed encryption");

    const claimed = claimDelivery(db, config, { id: "agt_test", user_id: "usr_test", kind: "codex", name: "Codex" }, result.deliveries[0].delivery_id);
    expect(claimed.status).toBe(200);
    if (claimed.status !== 200) throw new Error("claim failed");
    expect(claimed.payload?.transcript).toBe("Codex, test gateway managed encryption");
    expect(claimed.encrypted_payload).toBeUndefined();
    const afterClaim = db.prepare(`select encrypted_payload_json from agent_deliveries where id = ?`)
      .get(result.deliveries[0].delivery_id) as { encrypted_payload_json: string | null };
    expect(afterClaim.encrypted_payload_json).toBeNull();
  });

  it("sends ntfy error when no connector target exists", async () => {
    const { db, config } = seed();
    db.prepare(`delete from agent_connectors`).run();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const { encryptAppConfig } = await import("../src/services/ntfy.js");
    db.prepare(`insert into notification_targets (id, user_id, kind, label, encrypted_config_json, enabled, created_at, updated_at) values ('ntfy_no_target', 'usr_test', 'ntfy', 'Phone', ?, 1, ?, ?)`)
      .run(encryptAppConfig(config, { url: "https://ntfy.sh/no-target-topic" }), new Date().toISOString(), new Date().toISOString());
    const hub = new DeliveryStreamHub();
    const result = await enqueueRingMessage(db, config, hub, { id: "ring_test", user_id: "usr_test", name: "Ring" }, {
      message_id: "pebble-msg-no-target",
      recorded_at: "2026-06-02T19:30:00.000Z",
      transcript: "Codex, no target is configured",
      audio_url: null,
      metadata: {}
    });
    expect(result.ok).toBe(false);
    expect(result.deliveries).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledWith("https://ntfy.sh/no-target-topic", expect.objectContaining({ body: expect.stringContaining("no agent connector is configured") }));
    const dump = db.prepare(`select coalesce(group_concat(event_type || status || coalesce(metadata_json,'')), '') as text from activity_events`).get() as { text: string };
    expect(dump.text).not.toContain("no target is configured");
    fetchMock.mockRestore();
  });

  it("expires pending encrypted payloads and sends no-listener ntfy error", async () => {
    const { db, config } = seed();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const { encryptAppConfig } = await import("../src/services/ntfy.js");
    db.prepare(`insert into notification_targets (id, user_id, kind, label, encrypted_config_json, enabled, created_at, updated_at) values ('ntfy_expire', 'usr_test', 'ntfy', 'Phone', ?, 1, ?, ?)`)
      .run(encryptAppConfig(config, { url: "https://ntfy.sh/expire-topic" }), new Date().toISOString(), new Date().toISOString());
    db.prepare(`insert into ring_events (id, user_id, ring_id, source_message_id, message_hash, target_hint, payload_bytes, audio_bytes, received_at, expires_at, status, created_at) values ('evt_old', 'usr_test', 'ring_test', 'old', 'hash', 'codex', 10, null, '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', 'queued', '2026-01-01T00:00:00.000Z')`).run();
    db.prepare(`insert into agent_deliveries (event_id, user_id, agent_id, status, encrypted_payload_json, available_at, expires_at, created_at) values ('evt_old', 'usr_test', 'agt_test', 'pending', '{"ciphertext":"x"}', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z', '2026-01-01T00:00:00.000Z')`).run();
    expect(await expirePendingDeliveries(db, config, "2026-01-01T02:00:00.000Z")).toBe(1);
    const row = db.prepare(`select status, encrypted_payload_json from agent_deliveries where event_id = 'evt_old'`).get() as { status: string; encrypted_payload_json: string | null };
    expect(row.status).toBe("expired");
    expect(row.encrypted_payload_json).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("https://ntfy.sh/expire-topic", expect.objectContaining({ body: expect.stringContaining("no one is listening") }));
    const notification = db.prepare(`select event_type, status from activity_events where event_id = 'evt_old' and event_type = 'notification.no_listener'`).get() as { event_type: string; status: string };
    expect(notification.status).toBe("sent");
    fetchMock.mockRestore();
  });

  it("emits SSE availability metadata without payload content", async () => {
    const { db, config, agentToken } = seed();
    const hub = new DeliveryStreamHub();
    const app = new Hono().route("/api/agent", agentEventsRoutes(db, config, hub));
    db.prepare(`insert into ring_events (id, user_id, ring_id, source_message_id, message_hash, target_hint, payload_bytes, audio_bytes, received_at, expires_at, status, created_at) values ('evt_sse', 'usr_test', 'ring_test', 'sse', 'hash', 'codex', 10, null, ?, ?, 'queued', ?)`)
      .run(new Date().toISOString(), new Date(Date.now() + 60_000).toISOString(), new Date().toISOString());
    db.prepare(`insert into agent_deliveries (event_id, user_id, agent_id, status, encrypted_payload_json, available_at, expires_at, created_at) values ('evt_sse', 'usr_test', 'agt_test', 'pending', '{"ciphertext":"secret transcript"}', ?, ?, ?)`)
      .run(new Date().toISOString(), new Date(Date.now() + 60_000).toISOString(), new Date().toISOString());
    const response = await app.request("/api/agent/events", { headers: { Authorization: `Bearer ${agentToken}` } });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const chunk = await reader.read();
    reader.cancel();
    const text = new TextDecoder().decode(chunk.value);
    expect(text).toContain("delivery.available");
    expect(text).not.toContain("secret transcript");
  });

  it("publishes ntfy replies without storing reply text", async () => {
    const { db, config } = seed();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const { encryptAppConfig, publishNtfyReply } = await import("../src/services/ntfy.js");
    db.prepare(`insert into notification_targets (id, user_id, kind, label, encrypted_config_json, enabled, created_at, updated_at) values ('ntfy_test', 'usr_test', 'ntfy', 'Phone', ?, 1, ?, ?)`)
      .run(encryptAppConfig(config, { url: "https://ntfy.sh/test-topic" }), new Date().toISOString(), new Date().toISOString());
    await publishNtfyReply(db, config, "usr_test", "reply body");
    expect(fetchMock).toHaveBeenCalledWith("https://ntfy.sh/test-topic", expect.objectContaining({ body: "reply body" }));
    const activity = db.prepare(`select coalesce(group_concat(metadata_json), '') as text from activity_events`).get() as { text: string };
    expect(activity.text).not.toContain("reply body");
    fetchMock.mockRestore();
  });

  it("publishes Pushover replies with elevated priority for failures", async () => {
    const { db, config } = seed();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const { encryptAppConfig } = await import("../src/services/ntfy.js");
    const { publishPushoverReply } = await import("../src/services/pushover.js");
    db.prepare(`insert into pushover_targets (id, user_id, label, encrypted_config_json, enabled, created_at, updated_at) values ('pushover_test', 'usr_test', 'Phone', ?, 1, ?, ?)`)
      .run(encryptAppConfig(config, { userKey: "user-key", apiToken: "api-token" }), new Date().toISOString(), new Date().toISOString());
    await publishPushoverReply(db, config, "usr_test", "timed out", "failed");
    expect(fetchMock).toHaveBeenCalledWith("https://api.pushover.net/1/messages.json", expect.objectContaining({
      method: "POST",
      body: expect.any(URLSearchParams)
    }));
    const request = fetchMock.mock.calls[0]?.[1];
    expect((request?.body as URLSearchParams).get("priority")).toBe("2");
    expect((request?.body as URLSearchParams).get("retry")).toBe("60");
    expect((request?.body as URLSearchParams).get("message")).toBe("timed out");
    fetchMock.mockRestore();
  });

  it("accepts current mobile-app direct URL plus token ingest without setup exchange", async () => {
    const { db, config, ringToken } = seed();
    const hub = new DeliveryStreamHub();
    const app = new Hono().route("/api/ring", ringIngestRoutes(db, config, hub, () => false));
    const response = await app.request(`/api/ring/ingest?token=${encodeURIComponent(ringToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message_id: "mobile-direct-1",
        recorded_at: "2026-06-02T19:22:00.000Z",
        transcript: "Codex, handle this direct mobile webhook",
        audio_url: null,
        metadata: { source: "mobile-app" }
      })
    });
    const body = await response.json() as { ok: boolean; request_id: string };
    expect(response.status).toBe(202);
    expect(body.ok).toBe(true);
    expect(body.request_id.startsWith("req_")).toBe(true);
  });

  it("accepts current mobile-app multipart token and transcript fields", async () => {
    const { db, config, ringToken } = seed();
    const hub = new DeliveryStreamHub();
    const app = new Hono().route("/api/ring", ringIngestRoutes(db, config, hub, () => false));
    const form = new FormData();
    form.set("token", ringToken);
    form.set("message_id", "mobile-multipart-1");
    form.set("recorded_at", "2026-06-02T19:22:00.000Z");
    form.set("transcript", "Codex, handle this multipart webhook");
    form.set("metadata", JSON.stringify({ source: "mobile-app" }));
    const response = await app.request("/api/ring/ingest", {
      method: "POST",
      body: form
    });
    const body = await response.json() as { ok: boolean; request_id: string };
    expect(response.status).toBe(202);
    expect(body.ok).toBe(true);
    expect(body.request_id.startsWith("req_")).toBe(true);
  });

  it("accepts observed CoreApp multipart fields with X-Widget-Token", async () => {
    const { db, config, ringToken } = seed();
    const hub = new DeliveryStreamHub();
    const app = new Hono().route("/api/ring", ringIngestRoutes(db, config, hub, () => false));
    const form = new FormData();
    form.set("client", "ring");
    form.set("recordedAt", "1780428120000");
    form.set("transcription", "Codex, handle this observed mobile webhook");
    form.set("audio", new File([new Uint8Array([1, 2, 3])], "audio.mp4", { type: "audio/mp4" }));
    const response = await app.request("/api/ring/ingest", {
      method: "POST",
      headers: { "X-Widget-Token": ringToken, "X-Audio-Size": "3" },
      body: form
    });
    const body = await response.json() as { ok: boolean; request_id: string };
    expect(response.status).toBe(202);
    expect(body.ok).toBe(true);
    expect(body.request_id.startsWith("req_")).toBe(true);
  });

  it("routes a CoreApp double action to its configured agent and preserves the trigger", async () => {
    const { db, config, ringToken } = seed();
    const now = new Date().toISOString();
    const claudeKeypair = generateAgentKeypair();
    db.prepare(`insert into agent_connectors (id, user_id, kind, name, token_hash, encryption_public_key, last_seen_at, created_at, revoked_at) values ('agt_claude', 'usr_test', 'claude', 'Claude', ?, ?, null, ?, null)`)
      .run(hashToken(generateToken("ag_live"), config.tokenPepper), claudeKeypair.publicKey, now);
    db.prepare(`insert into user_settings (user_id, default_agent_kind, double_action_agent_kind, updated_at) values ('usr_test', 'codex', 'claude', ?)`)
      .run(now);
    const hub = new DeliveryStreamHub();
    const app = new Hono().route("/api/ring", ringIngestRoutes(db, config, hub, () => false));
    const form = new FormData();
    form.set("client", "ring");
    form.set("recordedAt", "1780428120000");
    form.set("transcription", "Handle this without a voice prefix");
    const response = await app.request("/api/ring/ingest", {
      method: "POST",
      headers: {
        "X-Widget-Token": ringToken,
        "X-Index-Trigger": "double-click-hold"
      },
      body: form
    });
    const body = await response.json() as { ok: boolean; deliveries: Array<{ delivery_id: number; agent_kind: string }> };
    expect(response.status).toBe(202);
    expect(body.deliveries).toHaveLength(1);
    expect(body.deliveries[0].agent_kind).toBe("claude");

    const claimed = claimDelivery(db, config, { id: "agt_claude", user_id: "usr_test", kind: "claude", name: "Claude" }, body.deliveries[0].delivery_id);
    expect(claimed.status).toBe(200);
    if (claimed.status !== 200) throw new Error("claim failed");
    const payload = decryptEnvelope<any>(claimed.encrypted_payload, claudeKeypair.privateKey);
    expect(payload.trigger).toBe("double-click-hold");
  });

  it("lets an explicit voice prefix override double-action routing", async () => {
    const { db, config } = seed();
    const now = new Date().toISOString();
    db.prepare(`insert into user_settings (user_id, default_agent_kind, double_action_agent_kind, updated_at) values ('usr_test', 'codex', 'claude', ?)`)
      .run(now);
    const result = await enqueueRingMessage(db, config, new DeliveryStreamHub(), { id: "ring_test", user_id: "usr_test", name: "Ring" }, {
      message_id: "double-prefixed",
      recorded_at: now,
      transcript: "Codex, keep this with Codex",
      trigger: "double-click-hold",
      audio_url: null,
      metadata: {}
    });
    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0].agent_kind).toBe("codex");
  });
});

import { watchRoutes } from "../src/routes/watch.js";
import { hashMessage } from "../src/services/crypto/token-hash.js";
const publisher="publisher-for-testing";
async function paired(){
 const {db,config,ringToken,agentToken}=seed();
 const {app,sweep}=watchRoutes(db,config,()=>false,hashMessage(publisher));
 const req=(path:string,token:string,data?:unknown)=>app.request("/"+path,{
    method:data?"POST":"GET",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(data)});
 const {code}=await (await req("invite",publisher,{})).json() as {code:string};
 const pair=async(scope:string)=>(await (await req("pair",code,{scope})).json() as {token:string}).token;
 return {db,config,app,sweep,req,code,ringToken,agentToken,face:await pair("now"),device:await pair("reply")};
}
it.each(["now","reply"])("expires an unused %s scope exactly 24 hours after issue",async scope=>{
 const {db,req,sweep,face,device}=await paired();
 vi.useFakeTimers();
 try {
   const start=Math.floor(Date.now()/1000)*1000;
   vi.setSystemTime(start);
   const {code,expires}=await (await req("invite",publisher,{})).json() as {code:string,expires:number};
   const end=start+86_400_000;
   expect(expires).toBe(end/1000);
   vi.setSystemTime(end-1000);
   sweep();
   const other=scope==="now"?"reply":"now";
   expect((await req("pair",code,{scope:other})).status).toBe(200);
   expect((await req("pair",code,{scope:other})).status).toBe(401);
   vi.setSystemTime(end);
   expect((await req("pair",code,{scope})).status).toBe(401);
   vi.setSystemTime(end+1000);
   sweep();
   expect((await req("pair",code,{scope})).status).toBe(401);
   expect((await req("now",scope==="now"?face:device)).status).toBe(200);
 }finally{vi.useRealTimers();db.close();}
});
it("isolates watch scopes, protects replies, expires and revokes",async()=>{
 const {db,req,sweep,face,device,code,ringToken,agentToken}=await paired();
 const card={title:"Train?",choices:["Later"],ttl:90,scene:[["clock",0,1,200,70,"ffffff",5,""]]};
 for(const t of [ringToken,agentToken,publisher,code])expect((await req("now",t)).status).toBe(401);
 for(const t of [device,face,agentToken,ringToken,code]){
   expect((await req("publish",t,card)).status).toBe(401);
   expect((await req("inbox",t)).status).toBe(401);
 }
 expect((await req("pair",code,{scope:"reply"})).status).toBe(401);
 expect((await req("publish",publisher,{...card,ttl:0})).status).toBe(400);
 expect((await req("publish",publisher,{...card,face:{style:"other"}})).status).toBe(400);
 const send=async()=> (await (await req("publish",publisher,card)).json() as {id:string}).id;
 const old=await send(),id=await send();
 expect(await (await req("now",face)).json()).toMatchObject({id,title:"Train?"});
 expect((await req("reply",face,{id,choice:0})).status).toBe(401);
 expect((await req("reply",device,{id:old,choice:0})).status).toBe(409);
 expect((await req("reply",device,{id,choice:2})).status).toBe(400);
 expect((await req("reply",device,{id,choice:0})).status).toBe(202);
 expect((await req("reply",device,{id,choice:0})).status).toBe(409);
 expect(JSON.stringify(db.prepare("select * from watch_inbox").all())).not.toContain("Later");
 expect(db.prepare("select id from agent_deliveries").all()).toHaveLength(0);
 expect(await (await req("inbox",publisher)).json()).toMatchObject({untrustedReplies:[{id,answer:"Later"}]});
 expect(await (await req("ack",publisher,{id})).json()).toEqual({removed:1});
 await send();
 vi.useFakeTimers();
 try {
   vi.advanceTimersByTime(91000); sweep();
   expect(await (await req("now",device)).json()).toBeNull();
   await req("revoke",publisher,{});
   expect((await req("now",device)).status).toBe(401);
 }finally{vi.useRealTimers();db.close();}
});

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
it("runs the actual phone JS against a local Hono relay, including replacement during reply",async()=>{
 const {db,app,device:ringToken,req}=await paired();
 const agentToken=publisher;
 const file=new URL("../../../watch/src/pkjs/index.js",import.meta.url);
 const examples=createRequire(file)("../../examples.cjs");
 const callbacks:Record<string,Function>={};
 let screen:any, pending:Promise<void>|undefined;
 class XHR {
  url="";method="";headers:Record<string,string>={};status=0;responseText="";onload!:()=>void;
  open(method:string,url:string){this.url=url.split("/api/watch")[1];this.method=method;}
  setRequestHeader(k:string,v:string){this.headers[k]=v;}
  send(body:string|null){
    pending=(async()=>{
     const r=await app.request(this.url,{method:this.method,headers:this.headers,body});
     this.status=r.status;this.responseText=await r.text();this.onload();
    })();
  }
 }
 runInNewContext(readFileSync(file,"utf8"),{
   require:(s:string)=>s==="./config"?{face:false,base:"https://test.invalid"}:examples,
   XMLHttpRequest:XHR,localStorage:{getItem:()=>ringToken},
   Pebble:{addEventListener:(k:string,f:Function)=>callbacks[k]=f,sendAppMessage:(s:any)=>screen=s}
 });
 async function publish(i:number){
   const r=await app.request("/publish",{method:"POST",headers:{Authorization:"Bearer "+agentToken,"Content-Type":"application/json"},body:JSON.stringify({...examples[i],ring:"ring_test"})});
   expect(r.status).toBe(200);
 }
 await publish(0);callbacks.ready();await pending;
 expect(screen.SCENE).toContain("Gare de Lyon");
 expect(screen).toMatchObject({STYLE:"comic",CONTEXT:"Gare de Lyon",COUNTDOWN:"yes"});
 const old=screen.ID;
 callbacks.appmessage({payload:{NONCE:"1234567890abcdef",VOICE:"L’été à Paris"}});await pending;
 expect(screen.STATUS).toBe("Queued");
 expect((await (await req("inbox",publisher)).json() as any).untrustedReplies[0].answer).toBe("L’été à Paris");
 await publish(1);callbacks.appmessage({payload:{ID:old,PICK:0}});await pending;
 expect(screen.STATUS).toBe("Replaced");
 callbacks.ready();await pending;
 expect(screen).toMatchObject({STYLE:"coast",COUNTDOWN:"",WEATHER:"clear"});
 expect(screen.A).toBe("More detail");
 callbacks.appmessage({payload:{ID:screen.ID,PICK:0}});await pending;
 expect(screen.STATUS).toBe("Queued");
 await publish(2);callbacks.ready();await pending;
 callbacks.appmessage({payload:{ID:screen.ID,VOICE:"Give me a summary"}});await pending;
 expect(screen.STATUS).toBe("Queued");
 await publish(3);callbacks.ready();await pending;
 expect(screen).toMatchObject({STYLE:"coast",WEATHER:"rain",COUNTDOWN:"yes"});
 db.close();
});

it("allows one publisher response only to the latest pending watch reply",async()=>{
 const {db,config,req,face,device}=await paired();
 const card={title:"Test",choices:["Tap"],ttl:90,scene:[["clock",0,1,200,70,"ffffff",5,""]]};
 const publish=async()=> (await (await req("publish",publisher,card)).json() as {id:string}).id;
 const respond=(replyTo:string,token=publisher)=>req("respond",token,{...card,replyTo});
 const tap=async()=>{
   const id=await publish();
   expect(await (await req("reply",device,{id,choice:0})).json()).toEqual({id,queued:true});
   return id;
 };
 const id=await tap();
 for(const token of [face,device])expect((await respond(id,token)).status).toBe(401);
 expect((await respond("wrong")).status).toBe(409);
 const results=await Promise.all([respond(id),respond(id)]);
 expect(results.map(r=>r.status).sort()).toEqual([200,409]);
 const next=await results.find(r=>r.ok)!.json() as {id:string};
 expect(next.id).not.toBe(id);
 expect(await (await req("now",face)).json()).toMatchObject({id:next.id});
 expect((await req("reply",device,{id:next.id,voice:"Tap"})).status).toBe(202);
 expect(await (await req("inbox",publisher)).json()).toMatchObject({untrustedReplies:[
   {id,source:"choice",answer:"Tap"},{id:next.id,source:"voice",answer:"Tap"}
 ]});
 expect((await respond(id)).status).toBe(409);
 await req("ack",publisher,{id:next.id});
 expect((await respond(next.id)).status).toBe(409);
 const stale=await tap(),newer=await publish();
 expect((await respond(stale)).status).toBe(409);
 expect(await (await req("now",face)).json()).toMatchObject({id:newer});
 const expired=await tap();
 db.prepare("update watch_inbox set expires=0 where id=?").run(expired);
 expect((await respond(expired)).status).toBe(409);
 const revoked=await tap();
 const restarted=watchRoutes(db,config,()=>false,hashMessage(publisher)).app;
 expect((await restarted.request("/respond",{method:"POST",
   headers:{Authorization:"Bearer "+publisher,"Content-Type":"application/json"},
   body:JSON.stringify({...card,replyTo:revoked})})).status).toBe(409);
 await req("revoke",publisher,{});
 expect((await respond(revoked)).status).toBe(409);
 db.close();
});

it("keeps standalone messages private, bounded, idempotent after ack and separate from cards",async()=>{
 const {db,config,req,device,face,ringToken,agentToken,code}=await paired();
 const msg={nonce:"1234567890abcdef",voice:"Café à l’île demain ?"};
 for(const token of [publisher,face,ringToken,agentToken,code,"unknown-device"])
   expect((await req("message",token,msg)).status).toBe(401);
 for(const voice of [" ","a\nb","a\u0000b","\u202etest","x".repeat(241),"\ud800"])
   expect((await req("message",device,{...msg,voice})).status).toBe(400);
 expect((await req("message",device,{...msg,id:"fake"})).status).toBe(400);
 const card={title:"Question",choices:["OK"],ttl:300,scene:[["clock",0,0,200,60,"ffffff",5,""]]};
 const live=await (await req("publish",publisher,card)).json() as {id:string};
 const r=await req("message",device,msg);
 expect(r.status).toBe(202);
 const receipt=await r.json() as {id:string};
 expect(receipt).toEqual({queued:true,id:expect.stringMatching(/^[a-zA-Z0-9_-]{16}$/)});
 expect((await (await req("now",face)).json() as any).id).toBe(live.id);
 expect(await (await req("inbox",publisher)).json()).toEqual({untrustedReplies:[
   {id:receipt.id,title:"Message Sarf",answer:msg.voice,at:expect.any(Number),source:"voice"}
 ]});
 for(const table of ["watch_inbox","watch_receipts"])
   expect(JSON.stringify(db.prepare("select * from "+table).all())).not.toContain("Café");
 expect((await req("ack",publisher,{id:receipt.id})).status).toBe(200);
 const restarted=watchRoutes(db,config,()=>false,hashMessage(publisher)).app;
 expect(await (await restarted.request("/message",{method:"POST",headers:{Authorization:"Bearer "+device},body:JSON.stringify(msg)})).json()).toEqual(receipt);
 expect(await (await req("inbox",publisher)).json()).toEqual({untrustedReplies:[]});
 expect((await req("message",device,{...msg,voice:"changed"})).status).toBe(409);
 expect((await req("reply",device,{id:live.id,choice:0})).status).toBe(202);
 for(let i=1;i<=5;i++)expect((await req("message",device,{...msg,nonce:msg.nonce+i})).status).toBe(i===5?429:202);
 expect((await req("respond",publisher,{...card,replyTo:live.id})).status).toBe(200);
 db.close();
});
