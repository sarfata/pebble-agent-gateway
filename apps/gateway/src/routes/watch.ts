import { Hono } from "hono";
import { nanoid } from "nanoid";
import { z } from "zod";
import { bodyLimit } from "hono/body-limit";
import { constantTimeEqual, hashMessage, hashToken } from "../services/crypto/token-hash.js";
import { encryptAppConfig, decryptAppConfig } from "../services/ntfy.js";
import type { Db } from "../db/migrate.js";
import type { GatewayConfig } from "../config.js";


const label = (n:number) => z.string().trim().min(1).max(n).regex(/^[ -~]+$/);
const card = z.object({
  title: label(38), choices: z.array(label(17)).min(1).max(3),
  ttl: z.number().int().min(60).max(7200),
  face: z.object({
    style: z.enum(["comic","coast"]),
    context: label(22),
    weather: z.enum(["clear","cloudy","rain"]).optional(),
    countdown: z.boolean().optional()
  }).strict().optional(),
  scene: z.array(z.tuple([z.enum(["box","text","clock","minutes"]),
    z.number().int().min(0).max(199), z.number().int().min(0).max(227),
    z.number().int().min(1).max(200), z.number().int().min(1).max(228),
    z.string().regex(/^[a-fA-F0-9]{6}$/), z.number().int().min(0).max(6),
    z.string().max(60).regex(/^[ -~]*$/)])).min(1).max(18)
}).refine(x=>x.scene.some(row=>row[0]==="clock") && new Set(x.choices).size===x.choices.length);
const reply = z.object({id:label(32), choice:z.number().int().min(0).max(2).optional(),
  voice:z.string().trim().min(1).max(240).optional()}).refine(x=>(x.choice===undefined)!==(x.voice===undefined));

const message = z.object({
  nonce:z.string().regex(/^[a-zA-Z0-9_-]{16,32}$/),
  voice:z.string().min(1).max(240).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u).trim().min(1)
}).strict();

// Single-owner pilot: entirely separate from ring ingestion and agent execution.
// No tables, keys, or bearer tokens shared with dashboard identities.
export function watchRoutes(db:Db, config:GatewayConfig, draining:()=>boolean, publisher?:string) {
  const app = new Hono();
  const now = ()=>Math.floor(Date.now()/1000);
  const hash = (s:string)=>hashToken(s,config.tokenPepper);
  type Slot = Omit<z.infer<typeof card>,"ttl"> & {id:string,expires:number};
  let slot:Slot|undefined;
  let replyTo:string|undefined;
  let invite:{digest:string,expires:number,used:Set<string>}|undefined;
  db.exec(`
    create table if not exists watch_devices (
      scope text primary key, digest text unique not null, expires integer not null
    );
    create table if not exists watch_inbox (
      id text primary key, payload text not null, expires integer not null
    );
    create table if not exists watch_receipts (
      nonce text primary key, digest text not null, id text not null, at integer not null
    );
  `);
  function sweep(){
    db.prepare("delete from watch_receipts where at<=?").run(now()-86400);
    if(slot && slot.expires<=now()) slot=undefined;
    if(invite && invite.expires<=now()) invite=undefined;
    db.prepare("delete from watch_devices where expires<=?").run(now());
    db.prepare("delete from watch_inbox where expires<=?").run(now());
  }
  const limits=new Map<string,{until:number,count:number}>();
  app.use("*",async(c,next)=>{
    c.header("Cache-Control","no-store");
    if(!publisher || draining()) return c.json({error:"unavailable"},503);
    const ip=c.req.header("Fly-Client-IP")??"local";
    let bucket=limits.get(ip);
    if(!bucket || bucket.until<=now()){
      if(limits.size>=1024){
        for(const [key,b] of limits) if(b.until<=now()) limits.delete(key);
        if(limits.size>=1024) return c.json({error:"busy"},429);
      }
      limits.set(ip,bucket={until:now()+60,count:0});
    }
    if(++bucket.count>90) return c.json({error:"busy"},429);
    const token=c.req.header("Authorization")?.match(/^Bearer ([a-zA-Z0-9_-]{12,64})$/)?.[1];
    if(!token) return c.json({error:"unauthorized"},401);
    const route=c.req.path.split("/").pop();
    if(route==="pair"){
      if(!invite || invite.expires<=now() || !constantTimeEqual(invite.digest,hash(token)))
        return c.json({error:"invalid code"},401);
    }else if(route==="now" || route==="reply" || route==="message"){
      const device=db.prepare("select scope from watch_devices where digest=? and expires>?").get(hash(token),now()) as {scope:string}|undefined;
      if(!device || (route!=="now" && device.scope!=="reply")) return c.json({error:"unauthorized"},401);
    }else if(!constantTimeEqual(hashMessage(token),publisher)) return c.json({error:"unauthorized"},401);
    await next();
  });
  app.use("*",bodyLimit({maxSize:8192}));
  app.post("/invite",c=>{
    const code=nanoid(16);
    invite={digest:hash(code),expires:now()+86_400,used:new Set()};
    return c.json({code,expires:invite.expires});
  });
  app.post("/pair",async c=>{
    const scope=(await c.req.json().catch(()=>null))?.scope;
    if(scope!=="now" && scope!=="reply") return c.json({error:"scope"},400);
    if(!invite || invite.used.has(scope) || invite.expires<=now() ||
        invite.digest!==hash(c.req.header("Authorization")!.slice(7))) return c.json({error:"invalid code"},401);
    const token=nanoid(43);
    db.prepare("insert or replace into watch_devices values (?,?,?)").run(scope,hash(token),now()+90*86400);
    invite.used.add(scope);
    return c.json({token});
  });
  app.post("/revoke",c=>{
    invite=slot=replyTo=undefined;
    db.prepare("delete from watch_devices").run();
    return c.json({ok:true});
  });
  app.on("POST",["/publish","/respond"],async c=>{
    const input=await c.req.json().catch(()=>null);
    const p=card.safeParse(input);
    if(!p.success) return c.json({error:"invalid scene"},400);
    // No awaits from this guard through slot replacement. Only the last
    // consumed card in this process can be answered, once and before ack.
    if(c.req.path.endsWith("/respond")){
      if(!replyTo || input.replyTo!==replyTo ||
          !db.prepare("select 1 from watch_inbox where id=? and expires>?").get(replyTo,now()))
        return c.json({error:"stale"},409);
    }
    replyTo=undefined;
    const {ttl,...body}=p.data;
    slot={...body,id:nanoid(16),expires:now()+ttl};
    return c.json({id:slot.id,expires:slot.expires});
  });
  app.get("/now",c=>c.json(slot && slot.expires>now()?slot:null));
  // Keep a keyed receipt beyond inbox acknowledgement. No card or replyTo mutation.
  const enqueueMessage=db.transaction(({nonce,voice}:z.infer<typeof message>)=>{
    const at=now();
    const digest=hash(nonce+":"+voice);
    const prior=db.prepare("select id,digest from watch_receipts where nonce=?").get(nonce) as {id:string,digest:string}|undefined;
    if(prior) return prior.digest===digest ? prior.id : "conflict";
    if(db.prepare("select 1 from watch_receipts where at>? limit 1 offset 4").get(at-60)
      || db.prepare("select 1 from watch_inbox where expires>? limit 1 offset 39").get(at))return "busy";
    const id=nanoid(16);
    const payload=encryptAppConfig(config,{id,title:"Message Sarf",answer:voice,source:"voice",at});
    db.prepare("insert into watch_inbox values (?,?,?)").run(id,payload,at+3600);
    db.prepare("insert into watch_receipts values (?,?,?,?)").run(nonce,digest,id,at);
    return id;
  });
  app.post("/message",async c=>{
    const p=message.safeParse(await c.req.json().catch(()=>null));
    if(!p.success)return c.json({error:"invalid message"},400);
    const id=enqueueMessage(p.data);
    if(id==="conflict")return c.json({error:id},409);
    if(id==="busy")return c.json({error:id},429);
    return c.json({queued:true,id},202);
  });
  app.post("/reply",async c=>{
    const p=reply.safeParse(await c.req.json().catch(()=>null));
    if(!p.success) return c.json({error:"invalid reply"},400);
    if(!slot || slot.id!==p.data.id || slot.expires<=now()) return c.json({error:"stale"},409);
    const answer=p.data.voice ?? slot.choices[p.data.choice!];
    if(!answer) return c.json({error:"unknown option"},400);
    const data={id:slot.id,title:slot.title,answer,source:p.data.voice===undefined?"choice":"voice",at:now()};
    db.prepare("insert into watch_inbox values (?,?,?)").run(slot.id,encryptAppConfig(config,data),now()+3600);
    replyTo=slot.id;
    slot=undefined;
    return c.json({queued:true,id:data.id},202);
  });
  app.get("/inbox",c=>{
    const rows=db.prepare("select payload from watch_inbox where expires>? order by rowid limit 50").all(now()) as {payload:string}[];
    return c.json({untrustedReplies:rows.map(r=>decryptAppConfig(config,r.payload))});
  });
  app.post("/ack",async c=>{
    const id=(await c.req.json().catch(()=>null))?.id;
    if(typeof id!=="string")return c.json({error:"id"},400);
    return c.json({removed:db.prepare("delete from watch_inbox where id=?").run(id).changes});
  });
  return {app,sweep};
}
