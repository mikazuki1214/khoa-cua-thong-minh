/*
 * Giả lập ESP32 để thử web/app khi chưa có phần cứng.
 * Chạy: node tools/sim-device.js  (cùng biến môi trường với server)
 * Kết nối MQTT broker thật (EMQX hoặc broker.emqx.io để thử nhanh).
 */
import "dotenv/config";
import mqtt from "mqtt";

const DEVICE_ID = process.env.DEVICE_ID || "cua-nha-1";
const BASE = `khoa-cua/${DEVICE_ID}`;
const url = process.env.MQTT_URL || "mqtt://broker.emqx.io:1883";

const simPins = { door: "1234", admin: "5678" };

const state = {
  door: "closed",
  locked: true,
  status: "Simulator online",
  cards: [{ uid: "A1:B2:C3:D4", name: "Nam", enabled: true }],
  fingers: [{ id: 1, name: "Mẹ", enabled: true }],
  enroll: { active: false, id: 0, stage: 0 },
  ip: "192.168.1.99",
  rssi: -55,
  uptime: 0,
};

const client = mqtt.connect(url, {
  username: process.env.MQTT_USER,
  password: process.env.MQTT_PASS,
  clientId: `sim-${DEVICE_ID}-${Math.random().toString(16).slice(2, 8)}`,
  will: { topic: `${BASE}/online`, payload: "0", qos: 1, retain: true },
});

function publishState() {
  state.uptime = Math.floor(process.uptime());
  client.publish(`${BASE}/state`, JSON.stringify(state), { retain: true });
}

function resp(id, ok, msg) {
  client.publish(`${BASE}/resp`, JSON.stringify({ id, ok, msg }));
}

function event(type, method, detail) {
  const e = {
    uid: `sim-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    ts: Date.now(), type, method, detail,
  };
  client.publish(`${BASE}/event`, JSON.stringify(e));
  // Giống firmware thật: gửi lịch sử qua HTTP để server lưu vào DB
  fetch(`${process.env.SERVER_URL || "http://localhost:3000"}/api/device/events`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-device-key": process.env.DEVICE_KEY || "dev-device-key",
    },
    body: JSON.stringify({ events: [e] }),
  }).catch(() => {});
}

client.on("connect", () => {
  console.log("[SIM] connected", url);
  client.subscribe(`${BASE}/cmd`, { qos: 1 });
  client.publish(`${BASE}/online`, "1", { retain: true });
  publishState();
  event("boot", "", state.ip);
});

client.on("message", (topic, payload) => {
  if (topic !== `${BASE}/cmd`) return;
  const { id, cmd, args } = JSON.parse(payload.toString());
  console.log("[SIM] cmd:", cmd, args);

  switch (cmd) {
    case "unlock":
      state.locked = false;
      state.status = "Đã mở khóa";
      resp(id, true, "Đã mở khóa");
      event("unlock", "App", "");
      publishState();
      setTimeout(() => {
        state.door = "open";
        event("door_open", "", "Cảm biến cửa");
        publishState();
        setTimeout(() => {
          state.door = "closed";
          state.locked = true;
          state.status = "Đã khóa";
          event("door_close", "", "Cảm biến cửa");
          event("lock", "", "Servo đã khóa chốt");
          publishState();
        }, 6000);
      }, 2500);
      break;
    case "lock":
      state.locked = true;
      state.status = "Đã khóa";
      resp(id, true, "Đã khóa");
      event("lock", "", "");
      publishState();
      break;
    case "sync":
      publishState();
      resp(id, true, "Đã đồng bộ trạng thái");
      break;
    case "card_add":
      resp(id, true, "Đưa thẻ mới vào đầu đọc RC522");
      setTimeout(() => {
        const uid = Array.from({ length: 4 }, () =>
          Math.floor(Math.random() * 256).toString(16).padStart(2, "0").toUpperCase()
        ).join(":");
        state.cards.push({ uid, name: "", enabled: true });
        event("card_added", "App", uid);
        resp("status", true, "Đã thêm thẻ RFID");
        publishState();
      }, 4000);
      break;
    case "card_remove":
      state.cards = state.cards.filter((c) => c.uid !== args.uid);
      event("card_removed", "App", args.uid);
      resp(id, true, "Đã xóa thẻ");
      publishState();
      break;
    case "card_enable": {
      const c = state.cards.find((c) => c.uid === args.uid);
      if (c) c.enabled = !!args.enabled;
      resp(id, true, c?.enabled ? "Đã bật thẻ" : "Đã tắt thẻ");
      publishState();
      break;
    }
    case "card_name": {
      const c = state.cards.find((c) => c.uid === args.uid);
      if (c) c.name = args.name;
      resp(id, true, "Đã lưu tên thẻ");
      publishState();
      break;
    }
    case "fp_add":
      resp(id, true, "Đặt ngón tay lên cảm biến 2 lần để thêm");
      state.enroll = { active: true, id: args.id, stage: 0 };
      publishState();
      setTimeout(() => { state.enroll.stage = 1; resp("status", true, "Đã đọc lần 1 — nhấc ngón tay"); publishState(); }, 3000);
      setTimeout(() => { state.enroll.stage = 2; resp("status", true, "Đặt lại ngón tay lần 2"); publishState(); }, 5000);
      setTimeout(() => {
        state.enroll = { active: false, id: 0, stage: 0 };
        state.fingers.push({ id: args.id, name: "", enabled: true });
        event("fp_added", "App", `ID ${args.id}`);
        resp("status", true, `Đã thêm vân tay ID ${args.id}`);
        publishState();
      }, 8000);
      break;
    case "fp_remove":
      state.fingers = state.fingers.filter((f) => f.id !== args.id);
      event("fp_removed", "App", `ID ${args.id}`);
      resp(id, true, "Đã xóa vân tay");
      publishState();
      break;
    case "fp_enable": {
      const f = state.fingers.find((f) => f.id === args.id);
      if (f) f.enabled = !!args.enabled;
      resp(id, true, f?.enabled ? "Đã bật vân tay" : "Đã tắt vân tay");
      publishState();
      break;
    }
    case "fp_name": {
      const f = state.fingers.find((f) => f.id === args.id);
      if (f) f.name = args.name;
      resp(id, true, "Đã lưu tên vân tay");
      publishState();
      break;
    }
    case "pin_door":
    case "pin_admin":
      if (!/^\d{4,8}$/.test(args.pin || "") || args.pin !== args.confirm) {
        resp(id, false, "PIN sai định dạng hoặc không khớp");
      } else if (cmd === "pin_admin" && args.oldPin !== simPins.admin) {
        resp(id, false, "Sai PIN admin hiện tại");
      } else if (args.pin === (cmd === "pin_door" ? simPins.admin : simPins.door)) {
        resp(id, false, "PIN mới phải khác PIN còn lại");
      } else {
        if (cmd === "pin_door") simPins.door = args.pin;
        else simPins.admin = args.pin;
        event("pin_changed", "App", cmd === "pin_door" ? "PIN cửa" : "PIN admin");
        resp(id, true, cmd === "pin_door" ? "Đã đổi PIN cửa" : "Đã đổi PIN admin");
      }
      break;
    case "restart":
      resp(id, true, "ESP32 sẽ restart sau 1.5 giây");
      break;
    case "wifi_portal":
      resp(id, true, "Đã mở cổng WiFi cài đặt (KhoaCua-CaiDat)");
      break;
    default:
      resp(id, false, "Lệnh không hỗ trợ");
  }
});

setInterval(publishState, 60000);
console.log("[SIM] Giả lập ESP32 đang chạy. Ctrl+C để dừng.");