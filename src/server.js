// src/server.js
import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import * as dbModule from "./db.js";
import nodemailer from "nodemailer";
import {smtpOptions,smtpFailure} from "./smtp.js";
import {installReports, reportMailer} from "./reports.js";
import { generalLimiter, writeLimiter, sensitiveLimiter, adminLimiter } from "./middlewares/rateLimit.js";
import { validateBody, validateQuery } from "./middlewares/validate.js";
import { songEditSchema, linkCreateSchema, linksListQuerySchema, currentReadingQuerySchema, tanachLinksQuerySchema, searchSongsQuerySchema } from "./validation/schemas.js";
import { buildSessionMiddleware } from "./auth/session.js";
import {installManagement,editorNotice} from "./management.js";
import { requireAdmin, requireStaff, attachAdminFlag } from "./middlewares/adminAuth.js";
import { portions, currentReading, sourceFor, books, torahCounts } from "./readings.js";
import { catalogue, normalizeReferences, songsFor, songsInChapter, submission } from "./catalog.js";
import { resolvePlatforms } from "./platforms.js";
import { platform, uniqueUrls } from "../public/platforms.js";
import {nameFields,nameVariants,sameName,searchableNames} from "../public/song-names.js";
import { visitData } from "./visits.js";
import {installMarks} from "./marks.js";
import { spotifyCover } from "./media.js";
import TANACH_FALLBACK from "./data/tanachFallback.js";
const {
  findSongByTitleUrl,
  insertLink,
  approveLinkByToken,
  approveLinkById,
  rejectLinkById,
  getPendingLinks,
} = dbModule;
const db = dbModule.default;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.set("trust proxy", 1);
app.use(await buildSessionMiddleware(dbModule.usePg, db));
app.use(attachAdminFlag(dbModule));
app.get("/",(req,res,next)=>{
  res.set("Cache-Control","private, no-store");
  if ((res.locals.isAdmin || res.locals.editor) && !req.query.p && !req.query.song && !req.query.view)
    return res.redirect(302,"/admin");
  next();
});

// ensure crawlers receive the favicon at the conventional path
app.get("/favicon.ico", (req, res) => {
  res.type("image/x-icon").sendFile(path.join(__dirname, "..", "public", "favicon.ico"));
});

// reuse the main logo for Apple touch icon requests so they don't 404
app.get("/apple-touch-icon.png", (req, res) => {
  res.type("image/png").sendFile(path.join(__dirname, "..", "public", "logo.png"));
});

// Only public document loads are visits. Health checks use /healthz.
app.get("/healthz", (req,res)=>res.sendStatus(200));
app.use((req,res,next)=>{
  if (req.method==="GET" && req.path==="/" && !res.locals.isAdmin && !res.locals.editor) {
    const visit=visitData(req);
    res.once("finish",()=>{
      if (res.statusCode<400) dbModule.recordVisit(...visit).catch(()=>console.error("Visit recording failed"));
    });
  }
  next();
});

// The public site and the private sign-in route share a shell.
app.use(
  express.static(path.join(__dirname, "..", "public"), {
    index: false,
  })
);

app.get(["/", "/admin"], async (req, res) => {
  if (req.path.startsWith("/admin")) res.set({"X-Robots-Tag":"noindex, nofollow","Cache-Control":"private, no-store"});
  const html = await fs.readFile(path.join(__dirname, "..", "public", "index.html"), "utf8");
  res.type("html").send(html);
});


function getBaseUrl() {
  const envUrl = process.env.APPROVAL_BASE_URL || process.env.PUBLIC_BASE_URL || process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (envUrl) return envUrl.replace(/\/$/, "");
  return process.env.RENDER ? "https://parasha-songs.com" : "http://localhost:" + PORT;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  });
}

app.get("/api/parshiot", (req, res) => res.json(portions));
app.use("/api", generalLimiter);
app.get("/api/session",(req,res)=>res.set("Cache-Control","private, no-store").json({isAdmin:res.locals.isAdmin,isEditor:!!res.locals.editor}));
app.get("/api/tanach/books", (req, res) => res.json(TANACH_FALLBACK));

// NEW: GET /api/links-tanach?book_id=&chapter=
app.get("/api/links-tanach", validateQuery(tanachLinksQuerySchema), async (req, res) => {
  try {
    const { book_id, chapter } = res.locals.validatedQuery;
    const rows = songsInChapter(catalogue(await dbModule.publicLinks()),book_id,chapter);
    res.json(rows);
  } catch (err) {
    console.error("links-tanach failed:", err);
    res.status(500).json({ ok: false, error: "tanach-links-failed" });
  }
});

app.get("/api/current-reading", validateQuery(currentReadingQuerySchema), (req, res) => {
  res.json(currentReading(res.locals.validatedQuery.loc));
});

app.get("/api/library", validateQuery(currentReadingQuerySchema), async (req, res) => {
  const reading = currentReading(res.locals.validatedQuery.loc);
  const songs = catalogue(await dbModule.publicLinks());
  res.set("Cache-Control", "no-store").json({
    isAdmin:res.locals.isAdmin, isEditor:!!res.locals.editor, playlists:await dbModule.listPlaylists(), portions, reading, songs, books, torahCounts, tanach:TANACH_FALLBACK, canResolve: Boolean(process.env.MUSICLINK_API_KEY)
  });
});

app.get("/api/platforms/:id", async (req,res) => {
  if (!/^[1-9][0-9]{0,8}$/.test(req.params.id)) return res.sendStatus(400);
  const [row] = await dbModule.publicLinks(Number(req.params.id));
  if (!row) return res.sendStatus(404);
  const urls=await resolvePlatforms(submission(row).urls);
  res.json({urls});
});

const markedPassage=await installMarks(app,dbModule,dbModule.usePg);
app.get("/api/passage/:id", async (req, res) => {
  if (!/^[1-9][0-9]{0,8}$/.test(req.params.id) || !["de","en","he"].includes(req.query.lang)) {
    return res.sendStatus(400);
  }
  const [row] = await dbModule.publicLinks(Number(req.params.id));
  const position = req.query.position ?? "0";
  if (!/^\d{1,3}$/.test(position) || Number(position)>119) return res.sendStatus(400);
  const citation = row && submission(row).references[Number(position)];
  const ref = citation && sourceFor(citation).ref;
  if (!ref) return res.sendStatus(404);
  try {
    res.set("Cache-Control", "private, no-cache").json(await markedPassage(row,ref,req.query.lang));
  } catch {
    res.status(502).json({ error: "passage-unavailable" });
  }
});

app.get("/api/cover/:track", async (req, res) => {
  if (!/^[a-zA-Z0-9]{22}$/.test(req.params.track)) return res.sendStatus(400);
  try {
    const url = await spotifyCover(req.params.track);
    res.set("Cache-Control", "public, max-age=43200").redirect(url);
  } catch {
    res.sendStatus(404);
  }
});

// 3) POST /api/links
app.post("/api/links", writeLimiter, validateBody(linkCreateSchema), async (req, res) => {
  const { song, added_by } = req.body;
  const references=normalizeReferences({...req.body,optionalVerses:true});
  if (references.error) return res.status(400).json(references);
  const urls=uniqueUrls([song.external_url,...(song.urls||[])]);
  const primary=urls[0] || null;
  const cleanTitle=song.title;
  const approved=catalogue(await dbModule.publicLinks());
  const targetId=req.body.existing_link_id;
  const target=targetId && approved.find(s=>s.submissions.some(group=>group.id===targetId));
  if (targetId && !target) return res.status(400).json({error:"unknown-song"});
  const keys=new Set(urls.map(url=>platform(url).key));
  const matches=approved.filter(s=>s.urls.some(url=>{
    const info=platform(url);
    return keys.has(info.key) && (info.track || info.service==="Zing" || sameName(s,song,"title"));
  }));
  if (matches.length>1 || (target && matches.length && matches[0]!==target)) {
    return res.status(409).json({error:"conflicting-songs"});
  }
  const known=target || matches[0] || approved.find(s=>!primary && !s.song_url &&
    nameFields.every(field=>sameName(s,song,field)));
  // A new reference can never change the names of a published song.
  if (known && !target && nameFields.some(field=>song[field+"_alt"] &&
      nameVariants(song,field).some(value=>!nameVariants(known,field).includes(value)))) {
    return res.status(409).json({error:"existing-names"});
  }
  const cleanUrl=known ? known.song_url : primary;
  const fresh=references.filter(entry=>!known?.references.some(r=>
    r.parasha_id===entry.parasha_id && r.target_kind===entry.target_kind &&
    r.target_id===entry.target_id && r.verse_ref===entry.verse_ref));
  const oldKeys=new Set(known ? known.urls.map(url=>platform(url).key) : [platform(primary)?.key]);
  const extraUrls=urls.filter(url=>!oldKeys.has(platform(url).key));
  if (!fresh.length && !extraUrls.length) return res.status(409).json({error:"duplicate"});
  // A platform-only submission retains an approved passage for older clients.
  const chosen=fresh.length ? fresh : known.submissions[0].references.slice(0,1);
  const [first,...rest]=chosen;
  const extras=rest.length || extraUrls.length ? JSON.stringify({references:rest,urls:extraUrls}) : null;
  const candidate=known ? null : await findSongByTitleUrl(cleanTitle,cleanUrl);
  const reuse=candidate && ["singer","composer","title_alt","singer_alt","composer_alt"]
    .every(k=>(candidate[k]||"")===(song[k]||""));
  const songId=known?.song_id || (reuse && candidate.id) || crypto.randomUUID();
  const newSong=!known && !reuse ? {...song,external_url:cleanUrl} : null;
  const isAdmin = res.locals.isAdmin || !!res.locals.editor;
  const notice=editorNotice(res.locals.editor,songId,known,known || song,
    known ? [...known.references,...fresh] : chosen,known ? [...known.urls,...extraUrls] : urls);
  const approvalToken = isAdmin ? null : crypto.randomBytes(24).toString("hex");
  const approvedAt = isAdmin ? new Date().toISOString() : null;

  const newId = await insertLink({
    ...first, extras, song_id: songId,
    added_by: added_by || null,
    status: isAdmin ? "approved" : "pending",
    approval_token: approvalToken,
    approved_at: approvedAt,
  },newSong,notice);
  if (notice) deliverNotice(notice.ticket).catch(()=>console.error("Editor notification queued"));

  // only notify if NOT admin session
  if (!isAdmin) {
    const baseUrl = getBaseUrl();
    const approvalUrl = approvalToken ? `${baseUrl}/api/links/approve/${approvalToken}` : null;
    notifyNewLink({
      link_id: newId,
      ...first,
      song_title: nameVariants(known || song,"title").join(" / "),
      singer: nameVariants(known || song,"singer").join(" / "),
      composer: nameVariants(known || song,"composer").join(" / "),
      song_url: uniqueUrls([cleanUrl,...extraUrls]).join(" · "),
      verse_ref: chosen.map(r=>[r.parasha_id,r.target_kind,r.verse_ref].filter(Boolean).join(" ")).join(" · "),
      added_by: added_by || null,
      timestamp: new Date().toISOString(),
      approval_url: approvalUrl,
    }).catch(() => {});
  }

  res.json({ ok: true, link_id: newId, status: isAdmin ? "approved" : "pending" });
});

const smtp=smtpOptions();
const mailTransporter=smtp ? nodemailer.createTransport(smtp) : null;
let smtpStatus=mailTransporter?"checking":null;
if (mailTransporter) {
  mailTransporter.verify()
    .then(() => {
      smtpStatus="verified";
      console.log("SMTP transporter verified");
    })
    .catch((err) => {
      smtpStatus=smtpFailure(err);
      console.error("SMTP transporter verify failed:",smtpStatus);
    });
}

const deliverNotice=installReports(app,dbModule,reportMailer(mailTransporter),Date.now,()=>smtpStatus);
async function notifyNewLink(payload) {
  const webhook = process.env.NOTIFY_WEBHOOK;
  const notifyEmail = process.env.NOTIFY_EMAIL?.trim();
  const brevoApiKey = process.env.BREVO_API_KEY?.trim();
  let delivered = false;

  const buildLines = () =>
    [
      `Parasha: ${payload.parasha_id}`,
      `Target: ${payload.target_kind}${payload.target_id ? " / " + payload.target_id : ""}`,
      `Title: ${payload.song_title || ""}`,
      `Singer: ${payload.singer || ""}`,
      `Composer: ${payload.composer || ""}`,
      `URL: ${payload.song_url || ""}`,
      `Verse: ${payload.verse_ref || ""}`,
      `Added by: ${payload.added_by || ""}`,
      `ID: ${payload.link_id}`,
      `Time: ${payload.timestamp}`,
      payload.approval_url ? `Approve: ${payload.approval_url}` : null,
    ].filter(Boolean);

  // 1) webhook if configured
  if (webhook && !brevoApiKey && !mailTransporter) {
    try {
      await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      delivered = true;
    } catch (err) {
      console.error("webhook notify failed:", err?.message || err);
    }
  }

  // 2) Brevo API (no SMTP port needed)
  if (!delivered && brevoApiKey && notifyEmail) {
    try {
      const subject = `New song added: ${payload.song_title || "(no title)"}`;
      const textLines = buildLines();

      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          accept: "application/json",
          "api-key": brevoApiKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          sender: {
            email: process.env.NOTIFY_FROM || "noreply@example.com",
            name: "Parasha Songs",
          },
          to: [{ email: notifyEmail }],
          subject,
          textContent: textLines.join("\n"),
          htmlContent: `<pre style="font-family:inherit">${textLines.map(escapeHtml).join("\n")}</pre>${payload.approval_url ? `<p><a href="${payload.approval_url}" style="font-size:16px;font-weight:bold;">Approve this song</a></p>` : ""}`,
        }),
      });

      if (!response.ok) {
        const err = await response.text();
        throw new Error(`Brevo API error: ${err}`);
      }
      delivered = true;
    } catch (err) {
      console.error("Brevo API notify failed:", err?.message || err);
    }
  }

  // 3) fallback: SMTP (will timeout on Render free tier)
  if (!delivered && mailTransporter && notifyEmail) {
    try {
      const subject = `New song added: ${payload.song_title || "(no title)"}`;
      const textLines = buildLines();
      await mailTransporter.sendMail({
        from: process.env.NOTIFY_FROM || process.env.SMTP_USER,
        to: notifyEmail,
        subject,
        text: textLines.join("\n"),
        html: `<pre style="font-family:inherit">${textLines.map(escapeHtml).join("\n")}</pre>${payload.approval_url ? `<p><a href="${payload.approval_url}" style="font-size:16px;font-weight:bold;">Approve this song</a></p>` : ""}`,
      });
      delivered = true;
    } catch (err) {
      console.error("email notify failed:", err?.message || err);
    }
  }

  // fallback
  if (!delivered) {
    console.log("Pending link:", payload.link_id);
  }
}

// 4) GET /api/links
app.get("/api/links", validateQuery(linksListQuerySchema), async (req, res) => {
  const { parasha_id, target_kind } = res.locals.validatedQuery;
  const rows = songsFor(catalogue(await dbModule.publicLinks()),parasha_id,target_kind);
  res.json(rows);
});

// Existing DELETE URLs now hide the selected record. Only admins see archived entries.
function archiveAction(kind,hidden) {
  return async(req,res)=>{
    const {id}=req.params;
    const valid=kind==="songs" ? /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) : /^[1-9]\d{0,8}$/.test(id);
    if (!valid) return res.status(400).json({error:"invalid-id"});
    const changed=await dbModule.setArchived(kind,id,hidden);
    if (!changed) return res.status(404).json({error:"missing-song"});
    res.json({ok:true,archived:hidden});
  };
}
for (const kind of ["links","songs"]) {
  app.delete("/api/"+kind+"/:id",requireAdmin,sensitiveLimiter,archiveAction(kind,true));
  app.post("/api/admin/archive/"+kind+"/:id/restore",requireAdmin,adminLimiter,archiveAction(kind,false));
}

app.get("/api/admin/archive",requireAdmin,async(req,res)=>{
  res.set("Cache-Control","private, no-store").json(await dbModule.archivedItems());
});

// total songs endpoint (uses db.js helper that works for both backends)
app.get("/api/total-songs", async (req, res) => {
  try {
    const total = await dbModule.getTotalSongs();
    res.json({ total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to get total count" });
  }
});

installManagement(app,dbModule);

app.get("/api/admin/links/pending", adminLimiter, requireAdmin, async (req, res) => {
  try {
    const pending = await getPendingLinks();
    res.set("Cache-Control","no-store").json(pending.map(row=>catalogue([row])[0]));
  } catch (err) {
    console.error("pending-links failed:", err);
    res.status(500).json({ error: "pending-links-error" });
  }
});

app.put("/api/admin/links/:id",adminLimiter,requireStaff,validateBody(songEditSchema),async(req,res)=>{
  if (!/^[1-9]\d{0,8}$/.test(req.params.id)) return res.sendStatus(400);
  const id=Number(req.params.id);
  const {song,pending}=req.body;
  if (pending && !res.locals.isAdmin) return res.sendStatus(403);
  const approved=catalogue(await dbModule.publicLinks());
  const edited=pending ? (await getPendingLinks()).find(row=>row.id===id) :
    approved.find(row=>row.submissions.some(group=>group.id===id));
  if (!edited) return res.status(404).json({error:"missing-song"});
  const keys=new Set(uniqueUrls([song.external_url,...song.urls]).map(u=>platform(u).key));
  if (approved.some(s=>s.song_id!==edited.song_id && s.urls.some(url=>keys.has(platform(url).key)))) {
    return res.status(409).json({error:"conflicting-songs"});
  }
  const notice=editorNotice(res.locals.editor,edited.song_id,edited,song,req.body.references,[song.external_url,...song.urls]);
  const result=await dbModule.editSong(id,req.body,notice);
  if (result.ok && notice) deliverNotice(notice.ticket).catch(()=>console.error("Editor notification queued"));
  res.status(result.ok?200:result.error==="invalid-reference"?400:409).json(result);
});

app.post("/api/admin/links/:id/approve", sensitiveLimiter, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const row = await approveLinkById(id);
    if (!row) {
      return res.status(404).json({ error: "link-not-found" });
    }
    res.json({ ok: true, link: row });
  } catch (err) {
    console.error("approve-link failed:", err);
    res.status(500).json({ error: "approve-failed" });
  }
});

app.post("/api/admin/links/:id/reject", sensitiveLimiter, requireAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const row = await rejectLinkById(id);
    if (!row) {
      return res.status(404).json({ error: "link-not-found" });
    }
    res.json({ ok: true, link: row });
  } catch (err) {
    console.error("reject-link failed:", err);
    res.status(500).json({ error: "reject-failed" });
  }
});

app.get("/api/links/approve/:token", async (req, res) => {
  const { token } = req.params;
  if (!token || token.length < 10) {
    return res.status(400).type("html").send(`<p>Invalid approval token.</p>`);
  }
  try {
    const result = await approveLinkByToken(token);
    if (!result) {
      return res
        .status(404)
        .type("html")
        .send(`<p>This approval link is not valid or was already used.</p>`);
    }
    const configuredBase = process.env.PUBLIC_BASE_URL || "/";
    const baseUrl = configuredBase === "/" ? "/" : configuredBase.replace(/\/$/, "");
    const safeTitle = escapeHtml(result.song_title || "the song");
    const safeHref = escapeHtml(baseUrl);
    res
      .status(200)
      .type("html")
      .send(
        `<!doctype html><html><head><meta charset="utf-8"><title>Song approved</title><style>body{font-family:system-ui,\"Segoe UI\",sans-serif;line-height:1.6;padding:2rem;background:#f4f8ff;color:#333;}a{color:#0056b3;text-decoration:none;}a:hover{text-decoration:underline;}</style></head><body><h1>Song approved</h1><p>Thank you! We have approved <strong>${safeTitle}</strong>.</p><p><a href="${safeHref}">Back to Parasha Songs</a></p></body></html>`
      );
  } catch (err) {
    console.error("approve-token failed:", err);
    res.status(500).type("html").send(`<p>Failed to approve this song.</p>`);
  }
});

app.get("/api/search/songs", validateQuery(searchSongsQuerySchema), async (req, res) => {
  const { q } = res.locals.validatedQuery;
  try {
    const rows = catalogue(await dbModule.publicLinks()).filter(s=>searchableNames(s).some(v=>v.toLowerCase().includes(q.toLowerCase()))).slice(0,30);
    res.json(rows);
  } catch (err) {
    console.error("search-songs failed:", err);
    res.status(500).json({ error: "search-failed" });
  }
});

// test notification endpoint
app.post("/api/test-notify", sensitiveLimiter, requireAdmin, async (req, res) => {
  const sample = {
    link_id: "TEST-123",
    parasha_id: "bereshit",
    target_kind: "parasha",
    target_id: null,
    song_title: "Test Song",
    song_url: "https://example.com/test",
    verse_ref: "Genesis 1:1",
    added_by: "tester",
    timestamp: new Date().toISOString(),
    approval_url: "https://example.com/approve",
  };
  try {
    await notifyNewLink(sample);
    res.json({ ok: true });
  } catch (err) {
    console.error("test-notify failed:", err);
    res.status(500).json({ ok: false, error: err.message || String(err) });
  }
});

// stats endpoint (admin-only)
app.get("/api/stats", adminLimiter, requireAdmin, async (req, res) => {
  try {
    const days=Number(req.query.days || 30);
    if (![7,30,90].includes(days)) return res.sendStatus(400);
    const stats = await dbModule.getVisitStats(days);
    res.set("Cache-Control","private, no-store").json(stats);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "stats-error" });
  }
});

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const listener = app.listen(PORT, HOST, (error) => {
  if (error) throw error;
  console.log(`listening on http://${HOST}:${listener.address().port}`);
});
