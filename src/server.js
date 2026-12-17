// src/server.js
import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import * as dbModule from "./db.js";
import nodemailer from "nodemailer";
import { generalLimiter, writeLimiter, sensitiveLimiter, adminLimiter } from "./middlewares/rateLimit.js";
import { validateBody, validateQuery } from "./middlewares/validate.js";
import { linkCreateSchema, linksListQuerySchema, currentReadingQuerySchema, tanachLinksQuerySchema, searchSongsQuerySchema } from "./validation/schemas.js";
import { buildSessionMiddleware } from "./auth/session.js";
import { requireAdmin, attachAdminFlag } from "./middlewares/adminAuth.js";
import { portions, currentReading, sourceFor, validForPortion, books } from "./readings.js";
import { hebrewText, passage, spotifyCover } from "./media.js";
import TANACH_FALLBACK from "./data/tanachFallback.js";
const {
  findSongByTitleUrl,
  insertSong,
  insertLink,
  getLinksByParasha,
  deleteLink,
  deleteSong,
  approveLinkByToken,
  approveLinkById,
  rejectLinkById,
  getPendingLinks,
  searchLinksBySongTitle,
} = dbModule;
const db = dbModule.default;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.set("trust proxy", 1);
app.use(await buildSessionMiddleware(dbModule.usePg, db));
app.use(attachAdminFlag);

// ensure crawlers receive the favicon at the conventional path
app.get("/favicon.ico", (req, res) => {
  res.type("image/x-icon").sendFile(path.join(__dirname, "..", "public", "favicon.ico"));
});

// reuse the main logo for Apple touch icon requests so they don't 404
app.get("/apple-touch-icon.png", (req, res) => {
  res.type("image/png").sendFile(path.join(__dirname, "..", "public", "logo.png"));
});

// Count visits to the public landing page.
app.use(async (req, res, next) => {
  // only track GET requests to main page
  if (req.method === "GET" && req.path === "/") {
    try {
      const ip = req.headers["x-forwarded-for"]?.split(",")[0] || 
                 req.headers["x-real-ip"] || 
                 req.socket.remoteAddress || 
                 "unknown";
      const userAgent = req.headers["user-agent"] || "";
      await dbModule.recordVisit(ip, userAgent);
    } catch (err) {
      console.error("Failed to record visit:", err);
    }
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
  if (req.path === "/admin") res.set("X-Robots-Tag", "noindex, nofollow");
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
app.get("/api/tanach/books", (req, res) => res.json(TANACH_FALLBACK));

// NEW: GET /api/links-tanach?book_id=&chapter=
app.get("/api/links-tanach", validateQuery(tanachLinksQuerySchema), async (req, res) => {
  try {
    const { book_id, chapter } = res.locals.validatedQuery;
    const rows = await dbModule.getLinksByTanach(book_id, chapter);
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
  const links = await dbModule.publicLinks();
  const songs = links.map(row => {
    const source = sourceFor(row);
    return { ...row, source, hebrew: hebrewText(source.ref) };
  });
  res.set("Cache-Control", "no-store").json({ portions, reading, songs, books });
});

app.get("/api/passage/:id", async (req, res) => {
  if (!/^[1-9][0-9]{0,8}$/.test(req.params.id) || !["de","en","he"].includes(req.query.lang)) {
    return res.sendStatus(400);
  }
  const [row] = await dbModule.publicLinks(Number(req.params.id));
  const ref = row && sourceFor(row).ref;
  if (!ref) return res.sendStatus(404);
  try {
    res.set("Cache-Control", "private, max-age=3600").json(await passage(ref, req.query.lang));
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
  const { parasha_id, target_kind, target_id, song, verse_ref, added_by, book_id, chapter } = req.body;

  if (!parasha_id || !target_kind || !song?.title) {
    return res.status(400).json({ error: "missing-fields" });
  }

  // For parasha/haftarah we still validate parasha exists; skip for tanach
  if (target_kind !== "tanach") {
    const parasha = portions.find((p) => p.id === parasha_id);
    if (!parasha) {
      return res.status(400).json({ error: "unknown-parasha" });
    }

    if (verse_ref) {
      const { ref } = sourceFor(req.body);
      if (!ref || (target_kind === "parasha" && !validForPortion(ref, parasha))) {
        return res.status(400).json({ error: "invalid-reference" });
      }
    }
    if (target_kind === "haftarah") {
      const haftarot = parasha.haftarot?.diaspora || [];
      const ok = haftarot.some((h) => h.id === target_id);
      if (!ok) {
        return res.status(400).json({ error: "haftarah-not-under-this-parasha" });
      }
    }
  }

  // values already sanitized by zod transforms
  const cleanTitle = song.title.trim();
  if (!cleanTitle) return res.status(400).json({ error: "missing-title" });
  const cleanUrl = song.external_url || null;

  // find or create song
  // Deduplicate by (title, external_url) so same title with different links are separate songs
  let existing = await findSongByTitleUrl(cleanTitle, cleanUrl || null);
  let songId;
  if (existing) {
    songId = existing.id;
  } else {
    songId = crypto.randomUUID();
    // version is not used anymore; store null
    await insertSong(songId, cleanTitle, null, cleanUrl || null);
  }

  // Compute target fields
  let finalTargetKind = target_kind;
  let finalTargetId = null;
  let finalParashaId = parasha_id;

  if (target_kind === "tanach") {
    // Use normalized book_id as parasha_id placeholder to satisfy schema/DB not null
    finalParashaId = book_id;
    finalTargetId = `${book_id}:${chapter}`;
  } else if (target_kind === "haftarah") {
    finalTargetId = target_id || null;
  }

  const isAdmin = !!req.session?.isAdmin;
  const approvalToken = isAdmin ? null : crypto.randomBytes(24).toString("hex");
  const approvedAt = isAdmin ? new Date().toISOString() : null;

  const newId = await insertLink({
    parasha_id: finalParashaId,
    target_kind: finalTargetKind,
    target_id: finalTargetId,
    song_id: songId,
    verse_ref: verse_ref || null,
    added_by: added_by || null,
    status: isAdmin ? "approved" : "pending",
    approval_token: approvalToken,
    approved_at: approvedAt,
  });

  // only notify if NOT admin session
  if (!isAdmin) {
    const baseUrl = getBaseUrl();
    const approvalUrl = approvalToken ? `${baseUrl}/api/links/approve/${approvalToken}` : null;
    notifyNewLink({
      link_id: newId,
      parasha_id: finalParashaId,
      target_kind: finalTargetKind,
      target_id: finalTargetId,
      song_title: cleanTitle,
      song_url: cleanUrl,
      verse_ref: verse_ref || null,
      added_by: added_by || null,
      timestamp: new Date().toISOString(),
      approval_url: approvalUrl,
    }).catch(() => {});
  }

  res.json({ ok: true, link_id: newId, status: isAdmin ? "approved" : "pending" });
});

// create mail transporter if SMTP env provided
let mailTransporter = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  mailTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "1" || process.env.SMTP_SECURE === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  // verify and log result
  mailTransporter.verify()
    .then(() => {
      console.log("SMTP transporter verified");
    })
    .catch((err) => {
      console.error("SMTP transporter verify failed:", err && err.message ? err.message : err);
    });
}

// replace the notifyNewLink function with this API-based version:
async function notifyNewLink(payload) {
  const webhook = process.env.NOTIFY_WEBHOOK;
  const notifyEmail = process.env.NOTIFY_EMAIL;
  const brevoApiKey = process.env.BREVO_API_KEY; // add this env var
  let delivered = false;

  const buildLines = () =>
    [
      `Parasha: ${payload.parasha_id}`,
      `Target: ${payload.target_kind}${payload.target_id ? " / " + payload.target_id : ""}`,
      `Title: ${payload.song_title || ""}`,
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
  // CHANGE THESE LINES:
  const { parasha_id, target_kind } = res.locals.validatedQuery;
  const rows = await getLinksByParasha(parasha_id, target_kind || null);
  res.json(rows);
});

// 5) DELETE /api/links/:id
app.delete("/api/links/:id", sensitiveLimiter, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const deleted = await deleteLink(id);
  res.json({ ok: true, deleted });
});

// 6) DELETE /api/songs/:id  (rarely used)
app.delete("/api/songs/:id", sensitiveLimiter, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const deleted = await deleteSong(id);
  res.json({ ok: true, deleted_song: deleted });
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

// admin token verification endpoint (used by the client to validate token)
app.post("/api/admin/login", adminLimiter, (req, res) => {
  const { token } = req.body || {};
  const expected = process.env.ADMIN_TOKEN;
  
  if (!expected) {
    return res.status(400).json({ error: "no-admin-configured" });
  }
  
  if (token && token === expected) {
    req.session.isAdmin = true;
    return res.json({ ok: true });
  }
  
  return res.status(401).json({ error: "invalid-token" });
});

app.post("/api/admin/logout", adminLimiter, (req, res) => {
  if (req.session) {
    req.session.destroy(() => res.json({ ok: true }));
  } else {
    res.json({ ok: true });
  }
});

app.get("/api/admin/verify", adminLimiter, (req, res) => {
  if (req.session?.isAdmin) return res.json({ ok: true });
  return res.status(401).json({ ok: false, error: "not-admin" });
});

app.get("/api/admin/links/pending", adminLimiter, requireAdmin, async (req, res) => {
  try {
    const pending = await getPendingLinks();
    res.json(pending);
  } catch (err) {
    console.error("pending-links failed:", err);
    res.status(500).json({ error: "pending-links-error" });
  }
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
    const rows = await searchLinksBySongTitle(q, 30);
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
    const stats = await dbModule.getVisitStats();
    res.json(stats);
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
