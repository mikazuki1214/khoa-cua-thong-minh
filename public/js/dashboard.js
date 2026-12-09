import { sendCommand } from "./api.js";
import { store, refreshState, runCommand, syncSoon } from "./state.js";
import { icon, toast, confirmDialog, withBusy, fmtUptime, relTime } from "./ui.js";

const $ = (id) => document.getElementById(id);
let els = null;

export function init() {
  els = {
    online: $("dash-online"),
    netBadge: $("net-badge"),
    lock: $("dash-lock"),
    door: $("dash-door"),
    locked: $("dash-locked"),
    status: $("dash-status"),
    offline: $("dash-offline"),
    unlock: $("btn-unlock"),
    lockBtn: $("btn-lock"),
    refresh: $("btn-refresh"),
    ip: $("dash-ip"),
    rssi: $("dash-rssi"),
    uptime: $("dash-uptime"),
    updated: $("dash-updated"),
    enroll: $("dash-enroll"),
  };

  els.refresh.innerHTML = icon("refresh");
  els.unlock.addEventListener("click", onUnlock);
  els.lockBtn.addEventListener("click", onLock);
  els.refresh.addEventListener("click", onRefresh);

  store.subscribe(render);
  setInterval(render, 30000);
  render();
}

function render() {
  if (!els) return;
  const { online, state, stateAt } = store;

  const badge = `<span class="dot ${online ? "dot-on" : "dot-off"}"></span>${online ? "Trực tuyến" : "Ngoại tuyến"}`;
  for (const el of [els.online, els.netBadge]) {
    el.className = "badge " + (online ? "badge-on" : "badge-off");
    el.innerHTML = badge;
  }

  els.lock.classList.toggle("open", !!state && !state.locked);
  els.door.textContent = state ? (state.door === "open" ? "Mở" : "Đóng") : "—";
  els.locked.textContent = state ? (state.locked ? "Đã khóa" : "Mở khóa") : "—";
  els.status.textContent = (state && state.status) || "Chưa có dữ liệu từ thiết bị";
  els.offline.hidden = online;

  const canControl = online && !!state;
  if (!els.unlock.classList.contains("loading")) els.unlock.disabled = !canControl;
  if (!els.lockBtn.classList.contains("loading")) els.lockBtn.disabled = !canControl;

  els.ip.textContent = (state && state.ip) || "—";
  els.rssi.textContent = state ? `${state.rssi} dBm` : "—";
  els.uptime.textContent = state ? fmtUptime(state.uptime) : "—";
  els.updated.textContent = stateAt ? relTime(stateAt) : "—";

  const en = state && state.enroll;
  const active = !!(en && en.active);
  els.enroll.hidden = !active;
  if (active) {
    els.enroll.innerHTML = `${icon("finger")}<span>Đang thêm vân tay ID ${en.id} — đặt ngón tay lên cảm biến (giai đoạn ${en.stage})</span>`;
  }
}

async function onUnlock() {
  const ok = await confirmDialog({
    title: "Mở khóa cửa",
    message: "Bạn chắc chắn muốn mở cửa?",
    confirmText: "Mở khóa",
  });
  if (!ok) return;
  const r = await runCommand(els.unlock, "unlock");
  if (r && r.ok) syncSoon(1500);
}

async function onLock() {
  const r = await runCommand(els.lockBtn, "lock");
  if (r && r.ok) syncSoon(1500);
}

function onRefresh() {
  withBusy(els.refresh, async () => {
    const r = await sendCommand("sync");
    if (!r.ok) toast(r.msg || "Không thể đồng bộ", "error");
    await refreshState({ silent: false });
  });
}