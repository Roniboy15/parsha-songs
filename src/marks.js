import {createHash,randomUUID} from "node:crypto";
import {z} from "zod";
import {wordParts,mergeRanges} from "../public/words.js";
import {nameOf,passage} from "./media.js";
import {sourceFor} from "./readings.js";
import {catalogue,submission} from "./catalog.js";
import {validateBody} from "./middlewares/validate.js";
import {markLimiter,markReviewLimiter} from "./middlewares/rateLimit.js";
import {requireAdmin} from "./middlewares/adminAuth.js";

const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stamp=(result,lang)=>hash(result.verses.map(v=>[v.number,lang==="he"?v.text:v.translation]));

const index=z.number().int().min(0).max(20000);
const schema=z.object({
  link:z.number().int().positive().max(999999999),
  position:z.number().int().min(0).max(119),
  language:z.enum(["he","en","de"]),
  revision:z.string().length(64),
  ranges:z.array(z.tuple([index,index])).max(64)
}).strict();

export async function installMarks(app,db,usePg) {
  const ddl="CREATE TABLE IF NOT EXISTS verse_marks ("+
    "id TEXT PRIMARY KEY, song_id "+(usePg?"UUID":"TEXT")+" NOT NULL REFERENCES songs(id) ON DELETE CASCADE, "+
    "citation TEXT NOT NULL, language TEXT NOT NULL, edition TEXT NOT NULL, selection TEXT NOT NULL, "+
    "revision TEXT NOT NULL, pending INTEGER NOT NULL, fingerprint TEXT UNIQUE NOT NULL, created_ms BIGINT NOT NULL); "+
    "CREATE UNIQUE INDEX IF NOT EXISTS live_verse_marks ON verse_marks(song_id,citation,language) WHERE pending=0";
  if (usePg) await db.default.query(ddl);
  else db.default.exec(ddl);

  const pgQuery=(client,sql,args)=>{
    let i=0;
    return client.query(sql.replace(/\?/g,()=>"$"+(++i)),args);
  };
  const read=async(sql,args=[])=>usePg ? (await pgQuery(db.default,sql,args)).rows : db.default.prepare(sql).all(...args);

  const bySong="SELECT * FROM verse_marks WHERE song_id=? AND citation=? AND pending=0";
  const byId="SELECT * FROM verse_marks WHERE id=? AND pending=1";
  const current=(rows,lang,edition)=>{
    const live=rows.find(row=>row.language===lang);
    return {revision:hash([edition,live?.id]),ranges:live?.edition===edition?JSON.parse(live.selection):[]};
  };
  async function getPassage(row,ref,lang) {
    const result=await passage(ref,lang);
    const rows=await read(bySong,[row.song_id,nameOf(ref)]);
    const marks={};
    for(const code of new Set(["he",lang])) marks[code]=current(rows,code,stamp(result,code));
    return {...result,marks};
  }

  // Read and replace a single language atomically. Old suggestions cannot
  // overwrite newer approvals even when two admins act at the same time.
  const select="SELECT * FROM verse_marks WHERE song_id=? AND citation=? AND language=?";
  async function update(key,plan) {
    if (!usePg) return db.default.transaction(()=>{
      const rows=db.default.prepare(select).all(...key);
      const {changes=[],status}=plan(rows);
      for (const [sql,args] of changes) db.default.prepare(sql).run(...args);
      return status;
    }).immediate();
    const client=await db.default.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM songs WHERE id=$1 FOR UPDATE",[key[0]]);
      const {rows}=await pgQuery(client,select,key);
      const {changes=[],status}=plan(rows);
      for(const args of changes) await pgQuery(client,...args);
      await client.query("COMMIT");
      return status;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {client.release();}
  }

  async function save(req,res,approve,suggestion) {
    const {link,position,language,revision,ranges}=req.body;
    const [row]=await db.publicLinks(link);
    const entry=row && submission(row).references[position];
    const ref=entry && sourceFor(entry).ref;
    if (!ref || (suggestion && (suggestion.song_id!==row.song_id || suggestion.citation!==nameOf(ref)))) {
      return res.status(404).json({error:"missing-song"});
    }
    let result;
    try { result=await passage(ref,language); }
    catch { return res.status(502).json({error:"passage-unavailable"}); }
    const count=wordParts(result.verses,language).flatMap(v=>v.parts).filter(p=>p.index!=null).length;
    if (!count || ranges.some(([a,b])=>a>b || b>=count)) return res.status(400).json({error:"invalid-range"});
    const edition=stamp(result,language);
    const selection=JSON.stringify(mergeRanges(ranges));
    const key=[row.song_id,nameOf(ref),language];
    const fingerprint=hash([key,revision,selection,approve]);
    const status=await update(key,rows=>{
      const before=current(rows.filter(r=>!r.pending),language,edition);
      if (before.revision!==revision || (suggestion && !rows.some(r=>r.id===suggestion.id && r.pending))) return {status:"stale"};
      if (selection===JSON.stringify(before.ranges) || rows.some(r=>r.fingerprint===fingerprint)) return {status:"duplicate"};
      const changes=[];
      if (approve) changes.push(["DELETE FROM verse_marks WHERE song_id=? AND citation=? AND language=? AND (pending=0 OR selection=?)",[...key,selection]]);
      else if (rows.length>=16) return {status:"limited"};
      changes.push(["INSERT INTO verse_marks(id,song_id,citation,language,edition,selection,revision,pending,fingerprint,created_ms) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [randomUUID(),...key,edition,selection,revision,approve?0:1,fingerprint,Date.now()]]);
      return {changes,status:approve?"approved":"pending"};
    });
    if (status==="approved" || status==="pending") return res.json({status});
    res.status(status==="limited"?429:409).json({error:status});
  }

  app.post("/api/marks",markLimiter,validateBody(schema),(req,res)=>save(req,res,res.locals.isAdmin===true));
  app.put("/api/admin/marks",requireAdmin,markReviewLimiter,validateBody(schema),(req,res)=>save(req,res,true));
  app.get("/api/admin/marks",requireAdmin,markReviewLimiter,async(req,res)=>{
    const rows=await read("SELECT * FROM verse_marks WHERE pending=1 ORDER BY created_ms");
    const songs=new Map(catalogue(await db.publicLinks()).map(s=>[s.song_id,s]));
    const pending=[];
    for (const r of rows) {
      const song=songs.get(r.song_id);
      const ref=song?.references.find(x=>x.source.ref && nameOf(x.source.ref)===r.citation);
      if (ref) pending.push({id:r.id,title:song.song_title,title_alt:song.title_alt,link:ref.id,position:ref.position,source:ref.source,
        language:r.language,revision:r.revision,ranges:JSON.parse(r.selection)});
    }
    res.set("Cache-Control","private, no-store").json(pending);
  });
  app.post("/api/admin/marks/:id/approve",requireAdmin,markReviewLimiter,validateBody(schema.pick({link:true,position:true})),async(req,res)=>{
    const [r]=await read(byId,[req.params.id]);
    if (!r) return res.status(409).json({error:"stale"});
    Object.assign(req.body,{language:r.language,revision:r.revision,ranges:JSON.parse(r.selection)});
    return save(req,res,true,r);
  });
  app.delete("/api/admin/marks/:id",requireAdmin,markReviewLimiter,async(req,res)=>{
    const args=[req.params.id];
    const sql="DELETE FROM verse_marks WHERE id=? AND pending=1";
    if (usePg) await pgQuery(db.default,sql,args);
    else db.default.prepare(sql).run(...args);
    res.json({ok:true});
  });
  return getPassage;
}
