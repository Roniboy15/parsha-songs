import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";
import {ipKeyGenerator,rateLimit} from "express-rate-limit";
import {z} from "zod";
import {clientAddress} from "./visits.js";

const sha=value=>createHash("sha256").update(value).digest("hex");
// Never expose the destination in this public repository, HTML or JSON.
// Only reuse an existing notification address if it belongs to this site owner.
const ownerHash="2a95b7a334589e7b79bd4210d43cd19b3b4e330b2749009616002f5b1c43338f";
export function reportRecipient(env) {
  return [env.REPORT_EMAIL,env.NOTIFY_EMAIL,env.SMTP_USER,env.NOTIFY_FROM]
    .map(v=>v?.trim().toLowerCase()).find(v=>v && sha(v)===ownerHash);
}

const categories={verse:"Vers oder Zuordnung",link:"Musiklink",song:"Liedangaben",site:"Website",other:"Sonstiges"};
const schema=z.object({
  category:z.enum(Object.keys(categories)),
  songId:z.number().int().positive().max(999999999).nullable(),
  message:z.string().trim().min(10).max(1200)
    .refine(text=>!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) && /[\p{L}\p{N}]/u.test(text))
    .refine(text=>(text.match(/https?:\/\/(?:www\.)?|www\./gi)||[]).length<=1),
  website:z.literal(""),
  token:z.string().max(160)
}).strict();

export function reportMailer(transport,env=process.env) {
  const to=reportRecipient(env);
  if (!to) return null;
  const sender=env.NOTIFY_FROM || env.SMTP_USER;
  if (!sender || (!env.BREVO_API_KEY && !transport)) return null;
  return async ({subject,text})=>{
    if (env.BREVO_API_KEY) {
      const result=await fetch("https://api.brevo.com/v3/smtp/email",{
        method:"POST",signal:AbortSignal.timeout(10000),redirect:"error",
        headers:{"api-key":env.BREVO_API_KEY,"Content-Type":"application/json","Accept":"application/json"},
        body:JSON.stringify({sender:{email:sender,name:"Parasha Songs"},to:[{email:to}],subject,textContent:text})
      });
      if (!result.ok) throw new Error("Mail service rejected the report");
    } else {
      const info=await transport.sendMail({from:sender,to,subject,text,disableFileAccess:true,disableUrlAccess:true});
      if (!info.accepted?.length) throw new Error("Report recipient rejected");
    }
  };
}

export function installReports(app,db,send,clock=Date.now) {
  const secret=process.env.SESSION_SECRET || randomBytes(32);
  const mac=value=>createHmac("sha256",secret).update("report:"+value).digest("hex");
  const requester=req=>mac("ip:"+ipKeyGenerator(clientAddress(req) || "unknown"));
  const attempts=rateLimit({windowMs:600000,limit:8,keyGenerator:requester,standardHeaders:true,legacyHeaders:false,message:{error:"limited"}});
  app.get("/api/reports/token",(req,res)=>{
    res.set("Cache-Control","no-store");
    if (!send) return res.status(503).json({error:"unavailable"});
    const stamp=clock()+"."+randomBytes(16).toString("hex");
    res.json({token:stamp+"."+mac(stamp+requester(req)),wait:2000});
  });
  app.post("/api/reports",attempts,async(req,res)=>{
    if (!send) return res.status(503).json({error:"unavailable"});
    if (req.get("sec-fetch-site")==="cross-site" || !req.is("application/json")) return res.sendStatus(403);
    const input=schema.safeParse(req.body);
    if (!input.success) return res.status(400).json({error:"invalid"});
    const {message,category,songId,token}=input.data;
    const sender=requester(req);
    const [time,id,signature]=token.split(".");
    const age=clock()-Number(time);
    if (!/^\d{13}\.[0-9a-f]{32}\.[0-9a-f]{64}$/.test(token) || age<2000 || age>7200000 ||
        !timingSafeEqual(Buffer.from(signature),Buffer.from(mac(time+"."+id+sender)))) {
      return res.status(403).json({error:"expired"});
    }
    const song=songId ? (await db.publicLinks(songId))[0] : null;
    if (songId && !song) return res.status(400).json({error:"invalid"});
    const fingerprint=mac("message:"+songId+":"+message.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}]+/gu," "));
    const ticket=sha(token);
    const decision=await db.reserveReport(ticket,sender,fingerprint,clock());
    if (decision!=="send") return res.status(decision==="duplicate"?409:429).json({error:decision});
    try {
      const subject="Parasha Songs · Meldung · "+categories[category];
      const text=[subject,song ? "Lied #"+song.id+" · "+song.song_title.replace(/[\r\n]/g," ") : "",
        "","Nachricht eines Besuchers","",message].join("\n");
      await send({subject,text});
      res.json({ok:true});
    } catch {
      await db.releaseReport(ticket);
      res.status(502).json({error:"delivery"});
    }
  });
}
