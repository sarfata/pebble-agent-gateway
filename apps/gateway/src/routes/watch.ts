import { Hono } from "hono";
import { nanoid } from "nanoid";
import { z } from "zod";
import { authenticateAgent, authenticateRing } from "../services/auth.js";
import { enqueueRingMessage } from "../services/queue/enqueue.js";
import type { AgentConnectorRow } from "../services/routing.js";
import type { Db } from "../db/migrate.js";
import type { GatewayConfig } from "../config.js";
import type { DeliveryStreamHub } from "../services/queue/stream.js";

const label = (n:number) => z.string().trim().min(1).max(n).regex(/^[ -~]+$/);
const card = z.object({
  ring: label(60), title: label(38), choices: z.array(label(17)).min(1).max(3),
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

export function watchRoutes(db:Db, config:GatewayConfig, hub:DeliveryStreamHub, draining:()=>boolean) {
  const app = new Hono();
  // Ephemeral, one active scene per paired device. Never persist watch content.
  const slots = new Map<string,{agent:string, data:Omit<z.infer<typeof card>,"ring"|"ttl"> & {id:string, expires:number}}>();
  const now = ()=>Math.floor(Date.now()/1000);
  app.use("*",async(c,next)=>{
    c.header("Cache-Control","no-store");
    if(draining()) return c.json({error:"draining"},503);
    if(!c.req.header("Authorization")?.startsWith("Bearer ")) return c.json({error:"unauthorized"},401);
    for(const [key,s] of slots) if(s.data.expires<=now()) slots.delete(key);
    await next();
  });
  app.post("/publish",async c=>{
    const a=authenticateAgent(db,config,c);
    if(!a) return c.json({error:"unauthorized"},401);
    const p=card.safeParse(await c.req.json().catch(()=>null));
    if(!p.success) return c.json({error:"invalid scene"},400);
    const {ring,ttl,...body}=p.data;
    if(!db.prepare("select 1 from rings where id=? and user_id=? and revoked_at is null").get(ring,a.user_id))
      return c.json({error:"unknown device"},404);
    const data={...body,id:nanoid(16),expires:now()+ttl};
    slots.set(ring,{agent:a.id,data});
    return c.json({id:data.id,expires:data.expires});
  });
  app.get("/now",c=>{
    const r=authenticateRing(db,config,c);
    if(!r) return c.json({error:"unauthorized"},401);
    const s=slots.get(r.id);
    if(!s || !db.prepare("select 1 from agent_connectors where id=? and user_id=? and revoked_at is null").get(s.agent,r.user_id))
      return c.json(null);
    return c.json(s.data);
  });
  app.post("/reply",async c=>{
    const r=authenticateRing(db,config,c);
    if(!r) return c.json({error:"unauthorized"},401);
    const p=reply.safeParse(await c.req.json().catch(()=>null));
    if(!p.success) return c.json({error:"invalid reply"},400);
    const s=slots.get(r.id);
    if(!s || s.data.id!==p.data.id || s.data.expires<=now()) return c.json({error:"stale"},409);
    const agent=db.prepare("select id,user_id,name,kind,encryption_public_key from agent_connectors where id=? and user_id=? and revoked_at is null").get(s.agent,r.user_id) as AgentConnectorRow|undefined;
    if(!agent) return c.json({error:"offline"},409);
    const answer=p.data.voice ?? s.data.choices[p.data.choice!];
    if(!answer) return c.json({error:"unknown option"},400);
    slots.delete(r.id);
    const result=await enqueueRingMessage(db,config,hub,r,{
      message_id:"watch-"+s.data.id,recorded_at:new Date().toISOString(),audio_url:null,
      transcript:"Watch response (not authorization for external actions): "+JSON.stringify({context:s.data.title,answer}),
      metadata:{scene:s.data.id,source:"watch"}
    },agent);
    return c.json({queued:result.ok && result.deliveries.length===1},202);
  });
  return app;
}
