import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initDb, insertEvents, listEvents } from "./db.js";
import {
  initAuth,
  checkLogin,
  signToken,
  verifyToken,
  listUsers,
  createUser,
  deleteUser,
  setUserPassword,
  findUser,
  countAdmins,
  countOwners,
  requireAuth,
  requireAdmin,
  requireDevice,
} from "./auth.js";
import { startMqtt, sendCommand, bus, device } from "./mqtt.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "256kb" }));

const sseClients = new Set();

function broadcast(kind, data) {
  const payload = `data: ${JSON.stringify({ kind, data })}\n\n`;
  for (const res of sseClients) res.write(payload);
}

bus.on("state", (data) => broadcast("state", data));
bus.on("online", (online) => broadcast("online", online));
bus.on("event", (data) => broadcast("event", data));
bus.on("admin", (data) => broadcast("admin", data));

// ---------- Đăng nhập ----------
const loginAttempts = new Map();

app.post("/api/login", async (req, res) => {
  const { username, password } = req.body || {};
  const uname = String(username || "").trim().toLowerCase();
  const key = `${req.ip}|${uname}`;
  const rec = loginAttempts.get(key) || { count: 0, blockedUntil: 0 };
  if (Date.now() < rec.blockedUntil) {
    return res.status(429).json({ ok: false, msg: "Thử quá nhiều lần, đợi 5 phút" });
  }

  const user =
    typeof password === "string" && uname ? await checkLogin(uname, password) : null;
  if (user) {
    loginAttempts.delete(key);
    return res.json({ ok: true, token: signToken(user), username: user.username, role: user.role });
  }

  rec.count++;
  if (rec.count >= 8) {
    rec.blockedUntil = Date.now() + 5 * 60 * 1000;
    rec.count = 0;
  }
  loginAttempts.set(key, rec);
  res.status(401).json({ ok: false, msg: "Sai tên đăng nhập hoặc mật khẩu" });
});

app.get("/api/me", requireAuth, (req, res) => {
  res.json({ ok: true, username: req.user.username, role: req.user.role });
});

// Chỉ admin được đổi mật khẩu đăng nhập (của chính mình, phải nhập mật khẩu cũ)
app.post("/api/password", requireAuth, requireAdmin, async (req, res) => {
  const { current, next } = req.body || {};
  const me = await checkLogin(req.user.username, current || "");
  if (!me) {
    return res.status(400).json({ ok: false, msg: "Mật khẩu hiện tại không đúng" });
  }
  if (typeof next !== "string" || next.length < 6 || next.length > 64) {
    return res.status(400).json({ ok: false, msg: "Mật khẩu mới cần 6-64 ký tự" });
  }
  await setUserPassword(req.user.username, next);
  res.json({ ok: true, msg: "Đã đổi mật khẩu đăng nhập" });
});

// ---------- Quản lý người dùng (chỉ admin) ----------
const USERNAME_RE = /^[a-z0-9_-]{3,20}$/;

app.get("/api/users", requireAuth, requireAdmin, async (req, res) => {
  res.json({ ok: true, users: await listUsers() });
});

app.post("/api/users", requireAuth, requireAdmin, async (req, res) => {
  const { username, password, role } = req.body || {};
  const uname = String(username || "").trim().toLowerCase();
  if (!USERNAME_RE.test(uname)) {
    return res.status(400).json({ ok: false, msg: "Tên đăng nhập 3-20 ký tự: chữ, số, _ -" });
  }
  if (typeof password !== "string" || password.length < 6 || password.length > 64) {
    return res.status(400).json({ ok: false, msg: "Mật khẩu cần 6-64 ký tự" });
  }
  if (role !== "admin" && role !== "user" && role !== "owner") {
    return res.status(400).json({ ok: false, msg: "Vai trò phải là owner, admin hoặc user" });
  }
  const meRole = req.user.role;
  if (role === "owner" && meRole !== "owner" && (await countOwners()) > 0) {
    return res.status(403).json({ ok: false, msg: "Chỉ chủ hệ thống mới tạo được tài khoản chủ hệ thống" });
  }
  if (role === "admin" && meRole !== "owner") {
    return res.status(403).json({ ok: false, msg: "Chỉ chủ hệ thống mới tạo được tài khoản admin" });
  }
  if (await findUser(uname)) {
    return res.status(400).json({ ok: false, msg: "Tên đăng nhập đã tồn tại" });
  }
  await createUser(uname, password, role);
  res.json({ ok: true, msg: `Đã tạo tài khoản ${uname}` });
});

app.delete("/api/users/:username", requireAuth, requireAdmin, async (req, res) => {
  const uname = String(req.params.username).toLowerCase();
  if (uname === req.user.username) {
    return res.status(400).json({ ok: false, msg: "Không thể tự xóa tài khoản của mình" });
  }
  const target = await findUser(uname);
  if (!target) return res.status(404).json({ ok: false, msg: "Không tìm thấy tài khoản" });
  if (target.role === "owner") {
    return res.status(403).json({ ok: false, msg: "Không thể xóa tài khoản chủ hệ thống" });
  }
  if (target.role === "admin" && req.user.role !== "owner") {
    return res.status(403).json({ ok: false, msg: "Chỉ chủ hệ thống mới xóa được tài khoản admin" });
  }
  if (target.role === "admin" && (await countAdmins()) <= 1) {
    return res.status(400).json({ ok: false, msg: "Phải còn ít nhất 1 admin" });
  }
  await deleteUser(uname);
  res.json({ ok: true, msg: `Đã xóa tài khoản ${uname}` });
});

app.post("/api/users/:username/password", requireAuth, requireAdmin, async (req, res) => {
  const uname = String(req.params.username).toLowerCase();
  const { next } = req.body || {};
  const target = await findUser(uname);
  if (!target) {
    return res.status(404).json({ ok: false, msg: "Không tìm thấy tài khoản" });
  }
  if (target.role === "owner") {
    return res.status(403).json({ ok: false, msg: "Không thể đặt lại mật khẩu chủ hệ thống — chỉ tự đổi khi biết mật khẩu cũ" });
  }
  if (target.role === "admin" && req.user.role !== "owner") {
    return res.status(403).json({ ok: false, msg: "Chỉ chủ hệ thống mới đặt lại được mật khẩu admin" });
  }
  if (typeof next !== "string" || next.length < 6 || next.length > 64) {
    return res.status(400).json({ ok: false, msg: "Mật khẩu mới cần 6-64 ký tự" });
  }
  await setUserPassword(uname, next);
  res.json({ ok: true, msg: `Đã đặt lại mật khẩu cho ${uname}` });
});

// ---------- Trạng thái & lệnh ----------
app.get("/api/state", requireAuth, (req, res) => {
  res.json({
    ok: true,
    online: device.online,
    state: device.state,
    stateAt: device.stateAt,
    serverTime: Date.now(),
  });
});

const ALLOWED_COMMANDS = new Set([
  "unlock", "lock", "restart", "wifi_portal", "sync",
  "card_add", "card_remove", "card_enable", "card_name",
  "fp_add", "fp_remove", "fp_enable", "fp_name",
  "pin_door", "pin_admin",
]);

// Người dùng thường: chỉ xem + mở/khóa cửa. Quản lý thẻ/vân tay/PIN/thiết bị: chỉ admin.
const USER_COMMANDS = new Set(["unlock", "lock", "sync"]);

app.post("/api/command", requireAuth, async (req, res) => {
  const { cmd, args } = req.body || {};
  if (!ALLOWED_COMMANDS.has(cmd)) {
    return res.status(400).json({ ok: false, msg: "Lệnh không hợp lệ" });
  }
  if (req.user.role !== "admin" && !USER_COMMANDS.has(cmd)) {
    return res.status(403).json({ ok: false, msg: "Chỉ admin mới được phép thao tác này" });
  }
  const result = await sendCommand(cmd, args || {});
  res.json(result);
});

// ---------- Lịch sử ----------
app.get("/api/events", requireAuth, async (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 50;
  const before = parseInt(req.query.before, 10) || undefined;
  const type = typeof req.query.type === "string" && req.query.type ? req.query.type : undefined;
  const events = await listEvents({ limit: limit + 1, before, type });
  const hasMore = events.length > limit;
  res.json({ ok: true, events: events.slice(0, limit), hasMore });
});

// ---------- SSE realtime ----------
app.get("/api/stream", (req, res) => {
  const token = req.query.token;
  if (!token || !verifyToken(token)) {
    return res.status(401).end();
  }
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write(`data: ${JSON.stringify({ kind: "online", data: device.online })}\n\n`);
  if (device.state) {
    res.write(`data: ${JSON.stringify({ kind: "state", data: device.state })}\n\n`);
  }
  sseClients.add(res);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// ---------- Thiết bị gửi lịch sử ----------
app.post("/api/device/events", requireDevice, async (req, res) => {
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 64) : [];
  const saved = await insertEvents(events);
  res.json({ ok: true, saved });
});

app.get("/api/health", (req, res) => res.json({ ok: true, time: Date.now() }));

// ---------- PWA ----------
const publicDir = path.join(__dirname, "..", "public");
app.use(express.static(publicDir));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(publicDir, "index.html")));

const PORT = process.env.PORT || 3000;

await initDb();
await initAuth();
startMqtt();
app.listen(PORT, () => console.log(`Smart Door server đang chạy cổng ${PORT}`));