import {createHash,randomBytes,randomUUID,timingSafeEqual} from "node:crypto";
import {z} from "zod";
import {rateLimit} from "express-rate-limit";
import {adminLimiter,sensitiveLimiter} from "./middlewares/rateLimit.js";
import {requireAdmin,requireStaff} from "./middlewares/adminAuth.js";
import {validateBody} from "./middlewares/validate.js";
import {portions} from "./readings.js";
import {playlistUrl,services} from "../public/playlists.js";
import {nameVariants} from "../public/song-names.js";

export const applicant=z.object({
  name:z.string().trim().min(1).max(100).regex(/^[^<>\x00-\x1f\x7f]+$/).refine(v=>/\p{L}/u.test(v) && !/https?:\/\//i.test(v)),
  email:z.string().trim().max(254).email().toLowerCase()
}).strict();
const digest=value=>createHash("sha256").update(value).digest();
const loginLimiter=rateLimit({windowMs:600000,limit:10,skipSuccessfulRequests:true,standardHeaders:true,legacyHeaders:false});
const playlistSchema=z.object(Object.fromEntries(Object.keys(services).map(service=>[service,
  z.string().trim().max(2048).nullish().transform((v,ctx)=>{
    if (!v) return null;
    const url=playlistUrl(service,v);
    if (!url) ctx.addIssue({code:"custom",message:"Invalid playlist"});
    return url;
  })]))).strict();

export function installManagement(app,db) {
  app.post("/api/admin/login",loginLimiter,async(req,res,next)=>{
    const {token,remember=true}=req.body || {};
    if (!process.env.ADMIN_TOKEN) return res.status(400).json({error:"no-admin-configured"});
    if (typeof token!=="string" || !token || token.length>2048) return res.sendStatus(401);
    const hash=digest(token);
    const owner=timingSafeEqual(hash,digest(process.env.ADMIN_TOKEN));
    const editor=owner ? null : await db.editorByCredential(hash.toString("hex"));
    if (!owner && !editor) return res.status(401).json({error:"invalid-token"});
    req.session.regenerate(err=>{
      if (err) return next(err);
      if (owner) req.session.isAdmin=true;
      else req.session.editorId=editor.id;
      if (remember===true) req.session.cookie.maxAge=30*86400000;
      else req.session.cookie.expires=null;
      req.session.save(error=>error ? next(error) : res.json({ok:true}));
    });
  });
  app.post("/api/admin/logout",(req,res,next)=>{
    req.session.destroy(error=>{
      if (error) return next(error);
      res.clearCookie("connect.sid");
      res.json({ok:true});
    });
  });
  app.get("/api/admin/verify",requireStaff,(req,res)=>res.json({ok:true,isAdmin:res.locals.isAdmin,isEditor:!!res.locals.editor}));

  app.get("/api/admin/editors",requireAdmin,adminLimiter,async(req,res)=>res.json(await db.listEditors()));
  app.post("/api/admin/editors",requireAdmin,sensitiveLimiter,validateBody(applicant),async(req,res)=>{
    const {name,email}=req.body;
    // Each password is a random 192-bit credential. Store only its digest.
    const password=randomBytes(24).toString("base64url");
    const editor=await db.addEditor(randomUUID(),name,email,digest(password).toString("hex"));
    if (!editor) return res.status(409).json({error:"editor-exists"});
    res.status(201).json({id:editor.id,password});
  });
  app.delete("/api/admin/editors/:id",requireAdmin,sensitiveLimiter,async(req,res)=>{
    if (!await db.revokeEditor(req.params.id)) return res.sendStatus(404);
    res.json({ok:true});
  });

  app.put("/api/admin/playlists/:id",requireAdmin,adminLimiter,validateBody(playlistSchema),async(req,res)=>{
    if (!portions.some(p=>p.id===req.params.id)) return res.sendStatus(404);
    await db.savePlaylists(req.params.id,req.body);
    res.json({portion:req.params.id,...req.body});
  });
  app.delete("/api/admin/archive/songs/:id",requireAdmin,sensitiveLimiter,
    validateBody(z.object({archived_at:z.string().min(1).max(64)}).strict()),async(req,res)=>{
      const {id}=req.params;
      if (!z.uuid().safeParse(id).success) return res.sendStatus(400);
      if (!await db.purgeArchivedSong(id,req.body.archived_at)) return res.status(409).json({error:"stale-song"});
      res.json({ok:true});
    });
}

function describe(song,refs,urls) {
  return ["Title","Singer","Composer"].map(field=>field+" · "+(nameVariants(song,field.toLowerCase()).join(" / ") || "—"))
    .concat("Links · "+(urls.filter(Boolean).join(" · ") || "—"),
      "Verses · "+(refs.map(r=>[r.parasha_id,r.book_id!==r.parasha_id && r.book_id,r.target_kind,r.verse_ref].filter(Boolean).join(" ")).join(" · ") || "—")).join("\n");
}

export function editorNotice(editor,id,previous,song,refs,urls) {
  if (!editor) return null;
  const now=Date.now(), subject="Parasha Songs · "+(previous?"Song edited":"Song added");
  const text=[subject,editor.name+" <"+editor.email+">",new Date(now).toISOString(),"Song ID · "+id,
    previous ? "\nBefore\n"+describe(previous,previous.references,previous.urls) : "",
    "\n"+(previous?"After":"New song")+"\n"+describe(song,refs,urls)].join("\n");
  return {ticket:randomBytes(32).toString("hex"),subject,text,now};
}
