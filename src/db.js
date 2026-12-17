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
  songs: ["singer","composer"], visits: ["country","device","entry"]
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

export async function reserveReport(ticket,sender,hash,now=Date.now()) {
  const cutoff=now-86400000;
  const values=[ticket,sender,hash,now];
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
    if (decision==="send") sqliteDb.prepare(insert+"(?,?,?,?)").run(...values);
    return decision;
  }).immediate();
  const client=await pgPool.connect();
  try {
    await client.query("BEGIN");
    // Serialize quota checks across Render instances without locking song data.
    await client.query("LOCK TABLE report_limits IN SHARE ROW EXCLUSIVE MODE");
    await client.query("DELETE FROM report_limits WHERE created_ms<=$1",[cutoff]);
    const decision=decide((await client.query(read)).rows);
    if (decision==="send") await client.query(insert+"($1,$2,$3,$4)",values);
    await client.query("COMMIT");
    return decision;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally { client.release(); }
}

export async function releaseReport(ticket) {
  if (usePg) await pgPool.query("DELETE FROM report_limits WHERE ticket=$1",[ticket]);
  else sqliteDb.prepare("DELETE FROM report_limits WHERE ticket=?").run(ticket);
}

// ---------- helper functions (same names for both backends) ----------

// find song by (title, version)
async function findSongByTitleVersion(title, version) {
  if (usePg) {
    const { rows } = await pgPool.query(
      `SELECT * FROM songs WHERE title = $1 AND COALESCE(version,'') = COALESCE($2,'') LIMIT 1`,
      [title, version || null]
    );
    return rows[0] || null;
  } else {
    return sqliteDb
      .prepare(
        "SELECT * FROM songs WHERE title = ? AND ifnull(version,'') = ifnull(?, '') LIMIT 1"
      )
      .get(title, version || null);
  }
}

// find song by (title, external_url)
async function findSongByTitleUrl(title, external_url) {
  if (usePg) {
    const { rows } = await pgPool.query(
      `SELECT * FROM songs WHERE title = $1 AND COALESCE(external_url,'') = COALESCE($2,'') LIMIT 1`,
      [title, external_url || null]
    );
    return rows[0] || null;
  } else {
    return sqliteDb
      .prepare(
        "SELECT * FROM songs WHERE title = ? AND ifnull(external_url,'') = ifnull(?, '') LIMIT 1"
      )
      .get(title, external_url || null);
  }
}

// insert song
async function insertSong(id, title, version, external_url, singer=null, composer=null) {
  if (usePg) {
    await pgPool.query(
      `INSERT INTO songs (id, title, version, external_url, singer, composer) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, title, version || null, external_url || null, singer || null, composer || null]
    );
  } else {
    sqliteDb
      .prepare(
        "INSERT INTO songs (id, title, version, external_url, singer, composer) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(id, title, version || null, external_url || null, singer || null, composer || null);
  }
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

// insert link
async function insertLink({
  parasha_id,
  target_kind,
  target_id,
  song_id,
  verse_ref,
  added_by,
  status = "pending",
  approval_token = null,
  approved_at = null,
  extras = null,
}) {
  if (usePg) {
    const { rows } = await pgPool.query(
      `INSERT INTO links
        (parasha_id, target_kind, target_id, song_id, verse_ref, added_by, status, approval_token, approved_at, extras)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        parasha_id,
        target_kind,
        target_id || null,
        song_id,
        verse_ref || null,
        added_by || null,
        status,
        approval_token || null,
        approved_at || null,
        extras,
      ]
    );
    return rows[0].id;
  } else {
    const info = sqliteDb
      .prepare(
        `INSERT INTO links
          (parasha_id, target_kind, target_id, song_id, verse_ref, added_by, status, approval_token, approved_at, extras)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        parasha_id,
        target_kind,
        target_id || null,
        song_id,
        verse_ref || null,
        added_by || null,
        status,
        approval_token || null,
        approved_at || null,
        extras
      );
    return info.lastInsertRowid;
  }
}

// NEW: get all links for a Tanach book chapter
async function getLinksByTanach(book_id, chapter, options = {}) {
  const { statuses = ["approved"] } = options;
  const targetKey = `${book_id}:${chapter}`;
  if (usePg) {
    const params = [targetKey];
    let sql =
      `
      SELECT l.id,
             l.parasha_id,
             l.target_kind,
             l.target_id,
             l.verse_ref,
             l.status,
             l.approved_at,
             l.added_at,
             s.title AS song_title, s.singer, s.composer,
             s.external_url AS song_url
      FROM links l
      JOIN songs s ON l.song_id = s.id
      WHERE l.target_kind = 'tanach'
        AND l.target_id = $1
      `;
    if (Array.isArray(statuses) && statuses.length > 0) {
      params.push(statuses);
      sql += ` AND l.status = ANY($${params.length})`;
    }
    sql += " ORDER BY l.added_at DESC";
    const { rows } = await pgPool.query(sql, params);
    return rows;
  } else {
    let sql =
      `
      SELECT l.id,
             l.parasha_id,
             l.target_kind,
             l.target_id,
             l.verse_ref,
             l.status,
             l.approved_at,
             l.added_at,
             s.title AS song_title, s.singer, s.composer,
             s.external_url AS song_url
      FROM links l
      JOIN songs s ON l.song_id = s.id
      WHERE l.target_kind = 'tanach'
        AND l.target_id = ?
      `;
    const params = [targetKey];
    if (Array.isArray(statuses) && statuses.length > 0) {
      const placeholders = statuses.map(() => "?").join(",");
      sql += ` AND l.status IN (${placeholders})`;
      params.push(...statuses);
    }
    sql += " ORDER BY l.added_at DESC";
    const stmt = sqliteDb.prepare(sql);
    return stmt.all(...params);
  }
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
         WHERE approval_token = $1
         RETURNING *
      )
      SELECT u.*, s.title AS song_title, s.singer, s.composer, s.external_url AS song_url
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
        WHERE approval_token = ?
        RETURNING *`
    );
    const row = updateStmt.get(token);
    if (!row) return null;
    const song = sqliteDb.prepare(`SELECT title AS song_title, external_url AS song_url FROM songs WHERE id = ?`).get(row.song_id);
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
         WHERE id = $1
         RETURNING *
      )
      SELECT u.*, s.title AS song_title, s.singer, s.composer, s.external_url AS song_url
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
        WHERE id = ?`
    );
    const info = update.run(id);
    if (!info.changes) return null;
    return sqliteDb
      .prepare(
        `SELECT l.*, s.title AS song_title, s.singer, s.composer, s.external_url AS song_url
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
         WHERE id = $1
         RETURNING *
      )
      SELECT u.*, s.title AS song_title, s.singer, s.composer, s.external_url AS song_url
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
        WHERE id = ?`
    );
    const info = update.run(id);
    if (!info.changes) return null;
    return sqliteDb
      .prepare(
        `SELECT l.*, s.title AS song_title, s.singer, s.composer, s.external_url AS song_url
           FROM links l
           JOIN songs s ON l.song_id = s.id
          WHERE l.id = ?`
      )
      .get(id);
  }
}

const linkFields=`l.id, l.song_id, l.extras, l.parasha_id, l.target_kind, l.target_id, l.verse_ref,
  s.title AS song_title, s.singer, s.composer, s.external_url AS song_url`;
const sharedSong=`EXISTS(SELECT 1 FROM links AS other
  WHERE other.song_id=l.song_id AND other.id<>l.id AND other.status IN ('approved','pending')) AS shared`;

async function getPendingLinks() {
  const sql=`SELECT ${linkFields}, ${sharedSong}, l.status, l.added_at
    FROM links l JOIN songs s ON l.song_id=s.id WHERE l.status='pending' ORDER BY l.added_at ASC`;
  return usePg ? (await pgPool.query(sql)).rows : sqliteDb.prepare(sql).all();
}

export async function editSong(linkId,body) {
  const where=body.pending ? "l.id=? AND l.status='pending'" :
    "l.status='approved' AND l.song_id=(SELECT song_id FROM links WHERE id=? AND status='approved')";
  const sql=`SELECT ${linkFields}, ${sharedSong} FROM links l JOIN songs s ON l.song_id=s.id
    WHERE ${where} ORDER BY l.added_at DESC, l.id DESC`;
  if (!usePg) {
    return sqliteDb.transaction(()=>{
      const plan=editPlan(sqliteDb.prepare(sql).all(linkId),body);
      if (plan.error) return plan;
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

// delete one link
async function deleteLink(id) {
  if (usePg) {
    const { rowCount } = await pgPool.query(
      `DELETE FROM links WHERE id = $1`,
      [id]
    );
    return rowCount;
  } else {
    const info = sqliteDb.prepare(`DELETE FROM links WHERE id = ?`).run(id);
    return info.changes;
  }
}

// delete a song (and links, PG will cascade)
async function deleteSong(id) {
  if (usePg) {
    // will cascade due to FK
    const { rowCount } = await pgPool.query(
      `DELETE FROM songs WHERE id = $1`,
      [id]
    );
    return rowCount;
  } else {
    sqliteDb.prepare("DELETE FROM links WHERE song_id = ?").run(id);
    const info = sqliteDb.prepare("DELETE FROM songs WHERE id = ?").run(id);
    return info.changes;
  }
}

// if your connection is `pool`:
const db = usePg ? pgPool : sqliteDb;
export default db;

// helper to get total distinct songs across links
export async function getTotalSongs() {
  if (usePg) {
    const { rows } = await pgPool.query(
      `SELECT COUNT(DISTINCT song_id) as total FROM links WHERE status = 'approved'`
    );
    return rows[0]?.total || 0;
  } else {
    const row = sqliteDb
      .prepare(`SELECT COUNT(DISTINCT song_id) as total FROM links WHERE status = 'approved'`)
      .get();
    return row?.total || 0;
  }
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
  deleteLink,
  deleteSong,
  getLinksByTanach, // ensure this is exported
  approveLinkByToken,
  approveLinkById,
  rejectLinkById,
  getPendingLinks,
};

// Only approved links, never moderation tokens or contributor data.
export async function publicLinks(id) {
  const query = `SELECT ${linkFields}
    FROM links l JOIN songs s ON s.id = l.song_id WHERE l.status = 'approved'`
    + (id ? ' AND l.id = ' + (usePg ? '$1' : '?') : '')
    + ' ORDER BY l.added_at DESC, l.id DESC';
  const params = id ? [id] : [];
  return usePg ? (await pgPool.query(query, params)).rows : sqliteDb.prepare(query).all(...params);
}
