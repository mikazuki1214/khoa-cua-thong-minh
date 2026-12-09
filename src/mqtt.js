import mqtt from "mqtt";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";

const DEVICE_ID = process.env.DEVICE_ID || "cua-nha-1";
const BASE = `khoa-cua/${DEVICE_ID}`;

export const topics = {
  cmd: `${BASE}/cmd`,
  resp: `${BASE}/resp`,
  state: `${BASE}/state`,
  online: `${BASE}/online`,
  event: `${BASE}/event`,
};

export const bus = new EventEmitter();

export const device = {
  online: false,
  state: null,
  stateAt: 0,
};

const pending = new Map();
let client = null;

export function startMqtt() {
  const url = process.env.MQTT_URL;
  if (!url) {
    console.warn("[MQTT] Chưa cấu hình MQTT_URL — chạy chế độ không có thiết bị");
    return;
  }

  client = mqtt.connect(url, {
    username: process.env.MQTT_USER,
    password: process.env.MQTT_PASS,
    clientId: `server-${crypto.randomBytes(4).toString("hex")}`,
    clean: true,
    reconnectPeriod: 5000,
    connectTimeout: 10000,
  });

  client.on("connect", () => {
    console.log("[MQTT] Đã kết nối broker");
    client.subscribe([topics.resp, topics.state, topics.online, topics.event], { qos: 1 });
  });

  client.on("error", (err) => console.error("[MQTT]", err.message));

  client.on("message", (topic, payload) => {
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch {
      if (topic === topics.online) {
        device.online = payload.toString() === "1";
        bus.emit("online", device.online);
      }
      return;
    }

    if (topic === topics.online) {
      device.online = data === true || data === 1 || payload.toString() === "1";
      bus.emit("online", device.online);
    } else if (topic === topics.state) {
      device.state = data;
      device.stateAt = Date.now();
      device.online = true;
      bus.emit("state", data);
      bus.emit("online", true);
    } else if (topic === topics.resp) {
      const p = pending.get(data.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(data.id);
        p.resolve({ ok: !!data.ok, msg: data.msg || "" });
      } else {
        // Phản hồi không khớp lệnh nào = tiến trình bất đồng bộ (ghi danh vân tay...)
        bus.emit("admin", { msg: data.msg || "", ok: !!data.ok });
      }
    } else if (topic === topics.event) {
      bus.emit("event", data);
    }
  });
}

export function sendCommand(cmd, args = {}, timeoutMs = 15000) {
  if (!client || !client.connected) {
    return Promise.resolve({ ok: false, msg: "Server chưa kết nối MQTT broker" });
  }
  if (!device.online) {
    return Promise.resolve({ ok: false, msg: "Thiết bị đang offline" });
  }

  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, msg: "Thiết bị không phản hồi (timeout)" });
    }, timeoutMs);
    pending.set(id, { resolve, timer });
    client.publish(topics.cmd, JSON.stringify({ id, cmd, args }), { qos: 1 });
  });
}