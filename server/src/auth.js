import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { db, kvGet } from "./db.js";

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex");
const DEVICE_KEY = process.env.DEVICE_KEY || "dev-device-key";
const TOKEN_TTL = "12h";

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(":");
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

export async function initAuth() {
  await db.execute(`CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at INTEGER NOT NULL
  )`);

  const count = await db.execute("SELECT COUNT(*) AS n FROM users");
  if (Number(count.rows[0].n) === 0) {
    const legacy = await kvGet("adminHash");
    const hash = legacy || hashPassword(process.env.ADMIN_PASSWORD || "123456");
    await db.execute({
      sql: "INSERT INTO users (username, hash, role, created_at) VALUES (?, ?, 'admin', ?)",
      args: ["admin", hash, Date.now()],
    });
    console.log("[AUTH] Đã tạo tài khoản admin ban đầu");
  }
}

export async function findUser(username) {
  const res = await db.execute({
    sql: "SELECT username, hash, role, created_at FROM users WHERE username = ?",
    args: [username],
  });
  return res.rows.length ? res.rows[0] : null;
}

export async function checkLogin(username, password) {
  const user = await findUser(username);
  if (!user || !verifyPassword(password, user.hash)) return null;
  return { username: user.username, role: user.role };
}

export async function listUsers() {
  const res = await db.execute("SELECT username, role, created_at FROM users ORDER BY created_at");
  return res.rows.map((r) => ({
    username: r.username,
    role: r.role,
    createdAt: Number(r.created_at),
  }));
}

export async function createUser(username, password, role) {
  await db.execute({
    sql: "INSERT INTO users (username, hash, role, created_at) VALUES (?, ?, ?, ?)",
    args: [username, hashPassword(password), role, Date.now()],
  });
}

export async function setUserPassword(username, password) {
  await db.execute({
    sql: "UPDATE users SET hash = ? WHERE username = ?",
    args: [hashPassword(password), username],
  });
}

export async function deleteUser(username) {
  await db.execute({ sql: "DELETE FROM users WHERE username = ?", args: [username] });
}

export async function countAdmins() {
  const res = await db.execute("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'owner')");
  return Number(res.rows[0].n);
}

export async function countOwners() {
  const res = await db.execute("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'");
  return Number(res.rows[0].n);
}

export function signToken(user) {
  return jwt.sign({ sub: user.username, role: user.role }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const payload = token ? verifyToken(token) : null;
  if (!payload) return res.status(401).json({ ok: false, msg: "Chưa đăng nhập" });

  const user = await findUser(payload.sub);
  if (!user) return res.status(401).json({ ok: false, msg: "Tài khoản không còn tồn tại" });

  req.user = { username: user.username, role: user.role };
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin" && req.user?.role !== "owner") {
    return res.status(403).json({ ok: false, msg: "Chỉ admin mới được phép thao tác này" });
  }
  next();
}

export function requireDevice(req, res, next) {
  if (req.headers["x-device-key"] !== DEVICE_KEY) {
    return res.status(403).json({ ok: false, msg: "Sai khóa thiết bị" });
  }
  next();
}