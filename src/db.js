// src/db.js
// Use Postgres on Render (when DATABASE_URL is set)
// Use SQLite locally (when DATABASE_URL is NOT set)

import process from "node:process";
import { editPlan } from "./song-edit.js";
import { visitReport } from "./visits.js";

const usePg = !!process.env.DATABASE_URL;

let pgPool = null;
let sqliteDb = null;

if (usePg) {
  // ---------- POSTGRES MODE ----------
  const { Pool } = await import("pg");

  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }, // Render needs this
  });

  // create tables
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS songs (
      id UUID PRIMARY KEY,
      title TEXT NOT NULL,
      version TEXT,
      external_url TEXT
    );
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS links (
      id SERIAL PRIMARY KEY,
      parasha_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      target_id TEXT,
      song_id UUID NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
      verse_ref TEXT,
      added_by TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      approval_token TEXT,
      approved_at TIMESTAMPTZ,
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS visits (
      id SERIAL PRIMARY KEY,
      ip VARCHAR(45) NOT NULL,
      user_agent TEXT,
      visited_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_visits_ip ON visits(ip);
    CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visited_at);
  `);

  // ensure new columns exist on older deployments
  await pgPool.query(`ALTER TABLE links ADD COLUMN IF NOT EXISTS approval_token TEXT;`);
  await pgPool.query("ALTER TABLE links ADD COLUMN IF NOT EXISTS extras TEXT");
  await pgPool.query(`ALTER TABLE links ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;`);
  await pgPool.query(`ALTER TABLE links ALTER COLUMN status SET DEFAULT 'pending';`);
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_links_approval_token
      ON links(approval_token)
      WHERE approval_token IS NOT NULL;
  `);
  await pgPool.query(`
    UPDATE links
       SET status = 'approved'
     WHERE (status IS NULL OR status = '' OR status NOT IN ('approved','pending','rejected'))
        OR (status = 'pending' AND approval_token IS NULL);
  `);
} else {
  // ---------- SQLITE MODE ----------
  const { default: Database } = await import("better-sqlite3");
  sqliteDb = new Database("parsha-songs.db");
  sqliteDb.pragma("busy_timeout = 5000");
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS songs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      version TEXT,
      external_url TEXT
    );
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parasha_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      target_id TEXT,
      song_id TEXT NOT NULL,
      verse_ref TEXT,
      added_by TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      approval_token TEXT,
      approved_at TEXT,
      added_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip TEXT NOT NULL,
      user_agent TEXT,
      visited_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_visits_ip ON visits(ip);
    CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visited_at);
  `);

  // Add missing columns for existing SQLite DBs
  const linkColumns = sqliteDb
    .prepare("PRAGMA table_info(links)")
    .all()
    .map((col) => col.name);

  if (!linkColumns.includes("approval_token")) {
    sqliteDb.exec(`ALTER TABLE links ADD COLUMN approval_token TEXT;`);
  }
  if (!linkColumns.includes("extras")) {
    sqliteDb.exec("ALTER TABLE links ADD COLUMN extras TEXT");
  }
  if (!linkColumns.includes("approved_at")) {
    sqliteDb.exec(`ALTER TABLE links ADD COLUMN approved_at TEXT;`);
  }

  sqliteDb.exec(`
    UPDATE links
       SET status = 'approved'
     WHERE (status IS NULL OR status = '' OR status NOT IN ('approved','pending','rejected'))
        OR (status = 'pending' AND (approval_token IS NULL OR approval_token = ''));
  `);
}

// Additive migration for both fresh installs and the original Render database.
for (const [table, columns] of Object.entries({
  songs: ["singer","composer","title_alt","singer_alt","composer_alt","archived_at"], links: ["archived_at"], visits: ["country","device","entry"]
})) {
  for (const column of columns) {
    if (usePg) await pgPool.query('ALTER TABLE '+table+' ADD COLUMN IF NOT EXISTS '+column+' TEXT');
    else if (!sqliteDb.pragma('table_info('+table+')').some(c=>c.name===column)) {
      sqliteDb.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' TEXT');
    }
  }
}

// Only hashes and a timestamp are kept for duplicate detection and rate limits.
const reportSchema=`CREATE TABLE IF NOT EXISTS report_limits (
  ticket TEXT PRIMARY KEY, sender_hash TEXT NOT NULL, fingerprint TEXT UNIQUE NOT NULL, created_ms BIGINT NOT NULL
)`;
if (usePg) await pgPool.query(reportSchema);
else sqliteDb.exec(reportSchema);

const inboxSchema=`CREATE TABLE IF NOT EXISTS report_inbox (
  ticket TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL, created_ms BIGINT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, due_ms BIGINT NOT NULL,
  failure TEXT
)`;
if (usePg) await pgPool.query(inboxSchema);
else sqliteDb.exec(inboxSchema);

const managementSchema=`CREATE TABLE IF NOT EXISTS editors (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, credential TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS playlists (
  portion TEXT PRIMARY KEY, spotify TEXT, apple TEXT, youtube TEXT
)`;
if (usePg) {
  await pgPool.query(managementSchema);
  await pgPool.query("ALTER TABLE report_inbox ADD COLUMN IF NOT EXISTS application TEXT");
} else {
  sqliteDb.exec(managementSchema);
  if (!sqliteDb.pragma("table_info(report_inbox)").some(c=>c.name==="application"))
    sqliteDb.exec("ALTER TABLE report_inbox ADD COLUMN application TEXT");
}

export async function reserveReport(ticket,sender,hash,now=Date.now(),mail) {
  const cutoff=now-86400000;
  const values=[ticket,sender,hash,now];
  const save="INSERT INTO report_inbox(ticket,subject,body,created_ms,due_ms,application) VALUES ";
  const message=mail && [ticket,mail.subject,mail.text,now,now,mail.application ? JSON.stringify(mail.application) : null];
  const decide=rows=>{
    if (rows.some(row=>row.ticket===ticket || row.fingerprint===hash)) return "duplicate";
    if (rows.length>=10 || rows.filter(row=>row.sender_hash===sender).length>=2) return "limited";
    return "send";
  };
  const read="SELECT ticket,sender_hash,fingerprint FROM report_limits";
  const insert="INSERT INTO report_limits(ticket,sender_hash,fingerprint,created_ms) VALUES ";
  if (!usePg) return sqliteDb.transaction(()=>{
    sqliteDb.prepare("DELETE FROM report_limits WHERE created_ms<=?").run(cutoff);
    const decision=decide(sqliteDb.prepare(read).all());
    if (decision==="send") {
      sqliteDb.prepare(insert+"(?,?,?,?)").run(...values);
      if (message) sqliteDb.prepare(save+"(?,?,?,?,?,?)").run(...message);
    }
    return decision;
  }).immediate();
  const client=await pgPool.connect();
  try {
    await client.query("BEGIN");
    // Serialize quota checks across Render instances without locking song data.
    await client.query("LOCK TABLE report_limits IN SHARE ROW EXCLUSIVE MODE");
    await client.query("DELETE FROM report_limits WHERE created_ms<=$1",[cutoff]);
    const decision=decide((await client.query(read)).rows);
    if (decision==="send") {
      await client.query(insert+"($1,$2,$3,$4)",values);
      if (message) await client.query(save+"($1,$2,$3,$4,$5,$6)",message);
    }
    await client.query("COMMIT");
    return decision;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally { client.release(); }
}

async function queryRows(sql,args=[]) {
  if (usePg) {
    let n=0;
    return (await pgPool.query(sql.replace(/\?/g,()=>"$"+(++n)),args)).rows;
  }
  const stmt=sqliteDb.prepare(sql);
  if (stmt.reader) return stmt.all(...args);
  stmt.run(...args);
  return [];
}

export async function reportInbox(now) {
  return queryRows("SELECT ticket,subject,body,created_ms,state,failure,application FROM report_inbox WHERE created_ms>? ORDER BY created_ms DESC",
    [now-30*86400000]);
}

export async function dueReports(now) {
  await queryRows("DELETE FROM report_inbox WHERE created_ms<=?",[now-30*86400000]);
  return queryRows("SELECT ticket FROM report_inbox WHERE state IN ('queued','sending') AND due_ms<=? ORDER BY due_ms LIMIT 5",[now]);
}

// Claim a job atomically even on multiple instances. An interrupted job can be
// picked up again once its lease expires. Never resend an accepted message.
export async function claimReport(ticket,now,manual) {
  const where=manual ? "state IN ('queued','failed')" : "state IN ('queued','sending') AND due_ms<=?";
  const [report]=await queryRows(`UPDATE report_inbox SET state='sending',attempts=attempts+1,due_ms=?
    WHERE ticket=? AND created_ms>? AND ${where} RETURNING subject,body,attempts`,
    [now+120000,ticket,now-30*86400000,...(manual?[]:[now])]);
  return report;
}

export function finishReport(ticket,attempt,state,failure,due) {
  return queryRows("UPDATE report_inbox SET state=?,failure=?,due_ms=? WHERE ticket=? AND attempts=? AND state='sending'",
    [state,failure,due,ticket,attempt]);
}

export const listEditors=()=>queryRows("SELECT id,name,email FROM editors ORDER BY name");
export const findEditor=async id=>(await queryRows("SELECT id,name,email FROM editors WHERE id=?",[id]))[0];
export const editorByCredential=async hash=>(await queryRows("SELECT id FROM editors WHERE credential=?",[hash]))[0];
export const addEditor=async(id,name,email,hash)=>(await queryRows(
  "INSERT INTO editors(id,name,email,credential) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id",
  [id,name,email,hash]))[0];
export const revokeEditor=async id=>(await queryRows("DELETE FROM editors WHERE id=? RETURNING id",[id]))[0];

export const listPlaylists=()=>queryRows("SELECT portion,spotify,apple,youtube FROM playlists");
export function savePlaylists(id,{spotify,apple,youtube}) {
  if (!spotify && !apple && !youtube) return queryRows("DELETE FROM playlists WHERE portion=?",[id]);
  return queryRows(`INSERT INTO playlists(portion,spotify,apple,youtube) VALUES (?,?,?,?)
    ON CONFLICT(portion) DO UPDATE SET spotify=excluded.spotify,apple=excluded.apple,youtube=excluded.youtube`,
    [id,spotify,apple,youtube]);
}

// ---------- helper functions (same names for both backends) ----------

// find song by (title, version)
async function findSongByTitleVersion(title, version) {
  if (usePg) {
    const { rows } = await pgPool.query(
      `SELECT * FROM songs WHERE archived_at IS NULL AND title = $1 AND COALESCE(version,'') = COALESCE($2,'') LIMIT 1`,
      [title, version || null]
    );
    return rows[0] || null;
  } else {
    return sqliteDb
      .prepare(
        "SELECT * FROM songs WHERE archived_at IS NULL AND title = ? AND ifnull(version,'') = ifnull(?, '') LIMIT 1"
      )
      .get(title, version || null);
  }
}

// find song by (title, external_url)
async function findSongByTitleUrl(title, external_url) {
  if (usePg) {
    const { rows } = await pgPool.query(
      `SELECT * FROM songs WHERE archived_at IS NULL AND title = $1 AND COALESCE(external_url,'') = COALESCE($2,'') LIMIT 1`,
      [title, external_url || null]
    );
    return rows[0] || null;
  } else {
    return sqliteDb
      .prepare(
        "SELECT * FROM songs WHERE archived_at IS NULL AND title = ? AND ifnull(external_url,'') = ifnull(?, '') LIMIT 1"
      )
      .get(title, external_url || null);
  }
}

const songFields=`s.title AS song_title, s.singer, s.composer, s.title_alt, s.singer_alt, s.composer_alt, s.external_url AS song_url`;

// Queue the owner's notification in the same transaction as the editor's change.
function noticeStatement({ticket,subject,text,now}) {
  return ["INSERT INTO report_inbox(ticket,subject,body,created_ms,due_ms) VALUES (?,?,?,?,?)",
    [ticket,subject,text,now,now]];
}

async function batch(statements) {
  if (!usePg) return sqliteDb.transaction(()=>{
    let result;
    for (const [sql,args] of statements) {
      const statement=sqliteDb.prepare(sql);
      result=statement.reader ? statement.get(...args) : statement.run(...args);
    }
    return result;
  }).immediate();
  const client=await pgPool.connect();
  try {
    await client.query("BEGIN");
    let result;
    for (const [sql,args] of statements) {
      let i=0;
      result=(await client.query(sql.replace(/\?/g,()=>"$"+(++i)),args)).rows[0];
    }
    await client.query("COMMIT");
    return result;
  } catch(error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {client.release();}
}

function songStatement(id,song,url) {
  return ["INSERT INTO songs (id,title,external_url,singer,composer,title_alt,singer_alt,composer_alt) VALUES (?,?,?,?,?,?,?,?)",
    [id,song.title,url || null,song.singer || null,song.composer || null,
      song.title_alt || null,song.singer_alt || null,song.composer_alt || null]];
}

async function insertSong(id,song,url) {
  await batch([songStatement(id,song,url)]);
}

// update song external_url (when we re-link an existing title/version with a new URL)
async function updateSongExternalUrl(id, external_url) {
  if (usePg) {
    await pgPool.query(
      `UPDATE songs SET external_url = $2 WHERE id = $1`,
      [id, external_url || null]
    );
  } else {
    sqliteDb
      .prepare(`UPDATE songs SET external_url = ? WHERE id = ?`)
      .run(external_url || null, id);
  }
}

async function insertLink(link,newSong,notice) {
  const statements=[];
  if (newSong) statements.push(songStatement(link.song_id,newSong,newSong.external_url));
  if (notice) statements.push(noticeStatement(notice));
  statements.push([`INSERT INTO links
    (parasha_id,target_kind,target_id,song_id,verse_ref,added_by,status,approval_token,approved_at,extras)
    VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`,
    [link.parasha_id,link.target_kind,link.target_id || null,link.song_id,link.verse_ref || null,
      link.added_by || null,link.status || "pending",link.approval_token || null,link.approved_at || null,link.extras || null]]);
  return (await batch(statements)).id;
}

// Explicit child deletion also supports older SQLite installations without FK cascades.
// Check the archive timestamp so a restored or re-archived song cannot be deleted by a stale tab.
export async function purgeArchivedSong(id,stamp) {
  const match="SELECT id FROM songs WHERE id=? AND archived_at=?";
  const args=[id,stamp];
  const statements=usePg ? [[match+" FOR UPDATE",args]] : [];
  for (const table of ["verse_marks","links"]) {
    statements.push(["DELETE FROM "+table+" WHERE song_id IN ("+match+")",args]);
  }
  statements.push(["DELETE FROM songs WHERE id=? AND archived_at=? RETURNING id",args]);
  return !!(await batch(statements));
}

// Approve a link by approval token (used from email confirmation)
async function approveLinkByToken(token) {
  if (!token) return null;
  if (usePg) {
    const { rows } = await pgPool.query(
      `
      WITH updated AS (
        UPDATE links
           SET status = 'approved',
               approval_token = NULL,
               approved_at = COALESCE(approved_at, NOW())
         WHERE approval_token = $1 AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)
         RETURNING *
      )
      SELECT u.*, ${songFields}
        FROM updated u
        JOIN songs s ON s.id = u.song_id
      `,
      [token]
    );
    return rows[0] || null;
  } else {
    const updateStmt = sqliteDb.prepare(
      `UPDATE links
          SET status = 'approved',
              approval_token = NULL,
              approved_at = COALESCE(approved_at, datetime('now'))
        WHERE approval_token = ? AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)
        RETURNING *`
    );
    const row = updateStmt.get(token);
    if (!row) return null;
    const song = sqliteDb.prepare(`SELECT ${songFields} FROM songs s WHERE s.id = ?`).get(row.song_id);
    return { ...row, ...song };
  }
}

async function approveLinkById(id) {
  if (!id) return null;
  if (usePg) {
    const { rows } = await pgPool.query(
      `
      WITH updated AS (
        UPDATE links
           SET status = 'approved',
               approval_token = NULL,
               approved_at = COALESCE(approved_at, NOW())
         WHERE id = $1 AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)
         RETURNING *
      )
      SELECT u.*, ${songFields}
        FROM updated u
        JOIN songs s ON s.id = u.song_id
      `,
      [id]
    );
    return rows[0] || null;
  } else {
    const update = sqliteDb.prepare(
      `UPDATE links
          SET status = 'approved',
              approval_token = NULL,
              approved_at = COALESCE(approved_at, datetime('now'))
        WHERE id = ? AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)`
    );
    const info = update.run(id);
    if (!info.changes) return null;
    return sqliteDb
      .prepare(
        `SELECT l.*, ${songFields}
           FROM links l
           JOIN songs s ON l.song_id = s.id
          WHERE l.id = ?`
      )
      .get(id);
  }
}

async function rejectLinkById(id) {
  if (!id) return null;
  if (usePg) {
    const { rows } = await pgPool.query(
      `
      WITH updated AS (
        UPDATE links
           SET status = 'rejected',
               approval_token = NULL,
               approved_at = NULL
         WHERE id = $1 AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)
         RETURNING *
      )
      SELECT u.*, ${songFields}
        FROM updated u
        JOIN songs s ON s.id = u.song_id
      `,
      [id]
    );
    return rows[0] || null;
  } else {
    const update = sqliteDb.prepare(
      `UPDATE links
          SET status = 'rejected',
              approval_token = NULL,
              approved_at = NULL
        WHERE id = ? AND status='pending' AND archived_at IS NULL AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)`
    );
    const info = update.run(id);
    if (!info.changes) return null;
    return sqliteDb
      .prepare(
        `SELECT l.*, ${songFields}
           FROM links l
           JOIN songs s ON l.song_id = s.id
          WHERE l.id = ?`
      )
      .get(id);
  }
}

const linkFields=`l.id, l.song_id, l.extras, l.parasha_id, l.target_kind, l.target_id, l.verse_ref,
  ${songFields}`;
const sharedSong=`EXISTS(SELECT 1 FROM links AS other
  WHERE other.song_id=l.song_id AND other.id<>l.id AND other.status IN ('approved','pending')) AS shared`;

async function getPendingLinks() {
  const sql=`SELECT ${linkFields}, ${sharedSong}, l.status, l.added_at
    FROM links l JOIN songs s ON l.song_id=s.id WHERE l.status='pending' AND l.archived_at IS NULL AND s.archived_at IS NULL ORDER BY l.added_at ASC`;
  return usePg ? (await pgPool.query(sql)).rows : sqliteDb.prepare(sql).all();
}

export async function editSong(linkId,body,notice) {
  const where=body.pending ? "l.id=? AND l.status='pending'" :
    "l.status='approved' AND l.song_id=(SELECT song_id FROM links WHERE id=? AND status='approved' AND archived_at IS NULL)";
  const sql=`SELECT ${linkFields}, ${sharedSong} FROM links l JOIN songs s ON l.song_id=s.id
    WHERE ${where} AND s.archived_at IS NULL AND l.archived_at IS NULL ORDER BY l.added_at DESC, l.id DESC`;
  if (!usePg) {
    return sqliteDb.transaction(()=>{
      const plan=editPlan(sqliteDb.prepare(sql).all(linkId),body);
      if (plan.error) return plan;
      if (notice) plan.changes.push(noticeStatement(notice));
      for (const [statement,params] of plan.changes) sqliteDb.prepare(statement).run(...params);
      return {ok:true};
    }).immediate();
  }
  const client=await pgPool.connect();
  const query=(statement,params)=>{
    let i=0;
    return client.query(statement.replace(/\?/g,()=>"$"+(++i)),params);
  };
  try {
    await client.query("BEGIN");
    const {rows}=await query(sql+" FOR UPDATE OF s,l",[linkId]);
    const plan=editPlan(rows,body);
    if (plan.error) {
      await client.query("ROLLBACK");
      return plan;
    }
    if (notice) plan.changes.push(noticeStatement(notice));
    for (const args of plan.changes) await query(...args);
    await client.query("COMMIT");
    return {ok:true};
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Hiding a recording never changes approval state or removes its passages.
// An individually hidden submission stays hidden when its parent is restored.
const db = usePg ? pgPool : sqliteDb;
export default db;

export async function setArchived(kind,id,hidden) {
  const table=kind==="songs"?"songs":"links";
  const scope=table==="links" ? " AND status='approved' AND song_id IN (SELECT id FROM songs WHERE archived_at IS NULL)" : "";
  const args=[hidden?new Date().toISOString():null,id];
  const sql="UPDATE "+table+" SET archived_at="+(usePg?"$1":"?")+" WHERE id="+(usePg?"$2":"?")+
    " AND archived_at IS "+(hidden?"NULL":"NOT NULL")+scope;
  return usePg ? (await pgPool.query(sql,args)).rowCount : sqliteDb.prepare(sql).run(...args).changes;
}

export async function archivedItems() {
  const sql=`SELECT s.id AS song_id, s.title, s.singer, s.composer, s.title_alt, s.singer_alt, s.composer_alt, s.archived_at,
      NULL AS link_id, NULL AS verse_ref, NULL AS parasha_id
    FROM songs s WHERE s.archived_at IS NOT NULL
    UNION ALL
    SELECT s.id, s.title, s.singer, s.composer, s.title_alt, s.singer_alt, s.composer_alt, l.archived_at, l.id, l.verse_ref, l.parasha_id
    FROM links l JOIN songs s ON s.id=l.song_id
    WHERE l.archived_at IS NOT NULL AND s.archived_at IS NULL AND l.status='approved'
    ORDER BY archived_at DESC`;
  return usePg ? (await pgPool.query(sql)).rows : sqliteDb.prepare(sql).all();
}

const visibleLinks="FROM links l JOIN songs s ON s.id=l.song_id WHERE l.status='approved' AND l.archived_at IS NULL AND s.archived_at IS NULL";
export async function getTotalSongs() {
  const sql="SELECT COUNT(DISTINCT l.song_id) AS total "+visibleLinks;
  const row=usePg ? (await pgPool.query(sql)).rows[0] : sqliteDb.prepare(sql).get();
  return Number(row.total);
}

export async function recordVisit(id,country,device,entry) {
  const params=[id,country,device,entry];
  const insert="INSERT INTO visits (ip,country,device,entry) VALUES ";
  if (usePg) await pgPool.query(insert+"($1,$2,$3,$4)",params);
  else sqliteDb.prepare(insert+"(?,?,?,?)").run(...params);
}

export async function getVisitStats(days=30) {
  const hour=usePg ? "FLOOR(EXTRACT(EPOCH FROM visited_at)/3600)" : "CAST(strftime('%s',visited_at)/3600 AS INTEGER)";
  const since=usePg ? "NOW() - INTERVAL '1 day'" : "datetime('now','-1 day')";
  const windowStart=usePg ? "NOW() - ($1 * INTERVAL '1 day')" : "datetime('now',?)";
  const totals=`SELECT COUNT(*) AS total, COUNT(CASE WHEN visited_at>=${since} THEN 1 END) AS today,
    COUNT(DISTINCT ip) AS unique_count FROM visits`;
  const group=`SELECT ${hour} AS hour, ip, country, device, entry, user_agent AS agent, COUNT(*) AS n
    FROM visits WHERE visited_at>=${windowStart} GROUP BY 1,2,3,4,5,6`;
  const sum=usePg ? (await pgPool.query(totals)).rows[0] : sqliteDb.prepare(totals).get();
  const rows=usePg ? (await pgPool.query(group,[days+1])).rows : sqliteDb.prepare(group).all("-"+(days+1)+" days");
  return {total:Number(sum.total),today:Number(sum.today),unique:Number(sum.unique_count),period:visitReport(rows,days)};
}

export {
  usePg,
  findSongByTitleVersion,
  findSongByTitleUrl,
  insertSong,
  updateSongExternalUrl,
  insertLink,
  approveLinkByToken,
  approveLinkById,
  rejectLinkById,
  getPendingLinks,
};

// Only approved links, never moderation tokens or contributor data.
export async function publicLinks(id) {
  const query = `SELECT ${linkFields} ${visibleLinks}`
    + (id ? ' AND l.id = ' + (usePg ? '$1' : '?') : '')
    + ' ORDER BY l.added_at DESC, l.id DESC';
  const params = id ? [id] : [];
  return usePg ? (await pgPool.query(query, params)).rows : sqliteDb.prepare(query).all(...params);
}
