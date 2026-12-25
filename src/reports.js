import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";
import {ipKeyGenerator,rateLimit} from "express-rate-limit";
import {z} from "zod";
import {requireAdmin} from "./middlewares/adminAuth.js";
import {sensitiveLimiter} from "./middlewares/rateLimit.js";
import {smtpFailure} from "./smtp.js";
import {applicant} from "./management.js";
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
const contact=z.object({
  category:z.enum(Object.keys(categories)),
  songId:z.number().int().positive().max(999999999).nullable(),
  message:z.string().trim().min(10).max(1200)
    .refine(text=>!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) && /[\p{L}\p{N}]/u.test(text))
    .refine(text=>(text.match(/https?:\/\/(?:www\.)?|www\./gi)||[]).length<=1),
  website:z.literal(""),
  token:z.string().max(160)
}).strict();

const schema=z.union([contact,applicant.extend({category:z.literal("editor"),website:z.literal(""),token:z.string().max(160)})]);

function deliveryError(code,retry=false) {
  return Object.assign(new Error("Report delivery failed"),{deliveryCode:code,retry});
}

export function reportMailer(transport,env=process.env) {
  const to=reportRecipient(env);
  if (!to) return null;
  const key=env.BREVO_API_KEY?.trim();
  const from=env.NOTIFY_FROM?.trim() || env.SMTP_USER?.trim();
  const sender=from?.match(/<([^<>]+)>/)?.[1].trim() || from;
  if (!sender || (!key && !transport)) return null;
  return async ({subject,text})=>{
    if (key) {
      const htmlContent="<pre>"+text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")+"</pre>";
      let result;
      try {
        result=await fetch("https://api.brevo.com/v3/smtp/email",{
          method:"POST",signal:AbortSignal.timeout(10000),redirect:"error",
          headers:{"api-key":key,"Content-Type":"application/json","Accept":"application/json"},
          body:JSON.stringify({sender:{email:sender,name:"Parasha Songs"},to:[{email:to}],subject,textContent:text,htmlContent})
        });
      } catch {throw deliveryError("brevo-network",true);}
      if (result.ok) return;
      const {code}=await result.json().catch(()=>({}));
      const reason=["unauthorized","permission_denied","not_enough_credits","invalid_parameter","missing_parameter","unauthorized_ip","invalid_sender"].includes(code)?code:"rejected";
      if (!transport || result.status===429 || result.status>=500) {
        throw deliveryError("brevo-"+result.status+"-"+reason,result.status===429 || result.status>=500);
      }
    }
    try {
      const info=await transport.sendMail({from:sender,to,subject,text,disableFileAccess:true,disableUrlAccess:true});
      if (!info.accepted?.length) throw deliveryError("smtp-rejected");
    } catch(error) {
      if (error.deliveryCode) throw error;
      const code=smtpFailure(error);
      throw deliveryError(code,!["smtp-525","smtp-535","smtp-EAUTH","smtp-EENVELOPE"].includes(code));
    }
  };
}

export function installReports(app,db,send,clock=Date.now,smtpStatus=()=>null) {
  async function deliver(ticket,manual=false) {
    const job=await db.claimReport(ticket,clock(),manual);
    if (!job) return null;
    let failure=null,delay=0;
    try {
      if (!send) throw deliveryError("not-configured");
      await send({subject:job.subject,text:job.body});
    } catch(error) {
      failure=error.deliveryCode || "unavailable";
      if (error.retry && job.attempts<=2) delay=job.attempts===1?300000:3600000;
      console.warn("Report delivery:",failure);
    }
    const state=!failure?"sent":delay?"queued":"failed";
    await db.finishReport(ticket,job.attempts,state,failure,clock()+delay);
    return {state,failure};
  }
  let running=false;
  async function processQueue(){
    if (running) return;
    running=true;
    try {
      for (const {ticket} of await db.dueReports(clock())) await deliver(ticket);
    } catch {console.error("Report queue unavailable");}
    finally {running=false;}
  }
  const timer=setInterval(processQueue,60000);
  timer.unref();

  app.get("/api/admin/reports",requireAdmin,async(req,res)=>{
    const reports=await db.reportInbox(clock());
    res.set("Cache-Control","private, no-store").json(req.query.overview==="1"?{reports,smtp:smtpStatus()}:reports);
  });
  app.post("/api/admin/reports/:ticket/retry",requireAdmin,sensitiveLimiter,async(req,res)=>{
    if (!/^[a-f0-9]{64}$/.test(req.params.ticket)) return res.sendStatus(400);
    const result=await deliver(req.params.ticket,true);
    if (!result) return res.status(409).json({error:"not-pending"});
    res.json(result);
  });

  const secret=process.env.SESSION_SECRET || randomBytes(32);
  const mac=value=>createHmac("sha256",secret).update("report:"+value).digest("hex");
  const requester=req=>mac("ip:"+ipKeyGenerator(clientAddress(req) || "unknown"));
  const attempts=rateLimit({windowMs:600000,limit:8,keyGenerator:requester,standardHeaders:true,legacyHeaders:false,message:{error:"limited"}});
  app.get("/api/reports/token",(req,res)=>{
    res.set("Cache-Control","no-store");
    const stamp=clock()+"."+randomBytes(16).toString("hex");
    res.json({token:stamp+"."+mac(stamp+requester(req)),wait:2000});
  });
  app.post("/api/reports",attempts,async(req,res)=>{
    if (req.get("sec-fetch-site")==="cross-site" || !req.is("application/json")) return res.sendStatus(403);
    const input=schema.safeParse(req.body);
    if (!input.success) return res.status(400).json({error:"invalid"});
    const {category,songId,token}=input.data;
    const application=category==="editor" ? {name:input.data.name,email:input.data.email} : null;
    const message=application ? application.name+"\n"+application.email : input.data.message;
    const sender=requester(req);
    const [time,id,signature]=token.split(".");
    const age=clock()-Number(time);
    if (!/^\d{13}\.[0-9a-f]{32}\.[0-9a-f]{64}$/.test(token) || age<2000 || age>7200000 ||
        !timingSafeEqual(Buffer.from(signature),Buffer.from(mac(time+"."+id+sender)))) {
      return res.status(403).json({error:"expired"});
    }
    const song=songId ? (await db.publicLinks(songId))[0] : null;
    if (songId && !song) return res.status(400).json({error:"invalid"});
    const fingerprint=application ? mac("application:"+application.email) : mac("message:"+songId+":"+message.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}]+/gu," "));
    const ticket=sha(token);
    const subject=application ? "Parasha Songs · Editor application" : "Parasha Songs · Kontakt · "+categories[category];
    const text=[subject,song ? "Lied #"+song.id+" · "+song.song_title.replace(/[\r\n]/g," ") : "",
      "",application ? "Name & email" : "Nachricht eines Besuchers","",message].join("\n");
    const decision=await db.reserveReport(ticket,sender,fingerprint,clock(),{subject,text,application});
    if (decision!=="send") return res.status(decision==="duplicate"?409:429).json({error:decision});
    const result=await deliver(ticket);
    // The inbox write succeeded even when the mail service is unavailable.
    const accepted=result?.state==="sent";
    const failure=result?.failure || "";
    const categoryCode=/401|403|EAUTH|525|535/.test(failure)?"authorization":
      /network|ETIMEDOUT|ECONNECTION|ESOCKET|EDNS/.test(failure)?"connection":
      /429|credits/.test(failure)?"quota":"service";
    res.status(accepted?200:202).json({ok:true,delivery:accepted?"sent":"inbox",...(!accepted && {reason:categoryCode})});
  });
  return deliver;
}
