import { createClient } from "@libsql/client";
import { mkdirSync } from "node:fs";

const url = process.env.TURSO_DATABASE_URL || "file:./data/local.db";
const authToken = process.env.TURSO_AUTH_TOKEN;

if (url.startsWith("file:")) {
  mkdirSync("data", { recursive: true });
}

export const db = createClient({ url, authToken });

export async function initDb() {
  await db.execute(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT UNIQUE,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL,
    method TEXT,
    detail TEXT,
    received_at INTEGER NOT NULL
  )`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_events_ts ON events (ts DESC)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT)`);
}

export async function insertEvents(events) {
  let saved = 0;
  const now = Date.now();
  for (const e of events) {
    if (!e || typeof e.type !== "string") continue;
    const ts = Number.isFinite(e.ts) && e.ts > 1600000000000 ? e.ts : now;
    const res = await db.execute({
      sql: `INSERT OR IGNORE INTO events (uid, ts, type, method, detail, received_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        String(e.uid || `${now}-${Math.random()}`),
        ts,
        e.type.slice(0, 40),
        e.method ? String(e.method).slice(0, 60) : null,
        e.detail ? String(e.detail).slice(0, 200) : null,
        now,
      ],
    });
    if (res.rowsAffected > 0) saved++;
  }
  return saved;
}

export async function listEvents({ limit = 50, before, type } = {}) {
  const args = [];
  let sql = "SELECT id, uid, ts, type, method, detail FROM events";
  const where = [];
  if (before) { where.push("id < ?"); args.push(before); }
  if (type) { where.push("type = ?"); args.push(type); }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += " ORDER BY id DESC LIMIT ?";
  args.push(Math.min(Math.max(limit, 1), 200));
  const res = await db.execute({ sql, args });
  return res.rows.map((r) => ({
    id: Number(r.id),
    uid: r.uid,
    ts: Number(r.ts),
    type: r.type,
    method: r.method,
    detail: r.detail,
  }));
}

export async function kvGet(key) {
  const res = await db.execute({ sql: "SELECT value FROM kv WHERE key = ?", args: [key] });
  return res.rows.length ? res.rows[0].value : null;
}

export async function kvSet(key, value) {
  await db.execute({
    sql: "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    args: [key, value],
  });
}