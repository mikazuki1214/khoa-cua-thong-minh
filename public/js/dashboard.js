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
    doorStatus: $("dash-door-status"),
    doorStatusText: $("dash-door-status-text"),
    status: $("dash-status"),
    offline: $("dash-offline"),
    toggleBtn: $("btn-toggle-lock"),
    refresh: $("btn-refresh"),
    ip: $("dash-ip"),
    rssi: $("dash-rssi"),
    uptime: $("dash-uptime"),
    updated: $("dash-updated"),
    enroll: $("dash-enroll"),
  };

  els.refresh.innerHTML = icon("refresh");
  els.toggleBtn.addEventListener("click", onToggleLock);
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

  // Door status banner
  if (state && state.door === "open") {
    els.doorStatus.hidden = false;
    els.doorStatus.classList.remove("door-closed");
    els.doorStatusText.textContent = "Cửa đang mở";
  } else if (state && state.door === "closed") {
    els.doorStatus.hidden = false;
    els.doorStatus.classList.add("door-closed");
    els.doorStatusText.textContent = "Cửa đã đóng";
  } else {
    els.doorStatus.hidden = true;
  }

  // Toggle button: hiển thị "Mở khóa" khi đang khóa, "Khóa lại" khi đang mở
  const isLocked = state && state.locked;
  const toggleIcon = isLocked ? "unlock" : "lock";
  const toggleText = isLocked ? "Mở khóa" : "Khóa lại";
  els.toggleBtn.innerHTML = `<span class="btn-ic" data-ic="${toggleIcon}"></span>${toggleText}`;
  // Re-render icon SVG
  const icEl = els.toggleBtn.querySelector(".btn-ic");
  if (icEl) icEl.innerHTML = icon(toggleIcon);

  const canControl = online && !!state;
  if (!els.toggleBtn.classList.contains("loading")) els.toggleBtn.disabled = !canControl;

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

async function onToggleLock() {
  const { state } = store;
  const isLocked = state && state.locked;
  const cmd = isLocked ? "unlock" : "lock";
  const title = isLocked ? "Mở khóa cửa" : "Khóa cửa";
  const message = isLocked ? "Bạn chắc chắn muốn mở cửa?" : "Bạn chắc chắn muốn khóa cửa?";
  const confirmText = isLocked ? "Mở khóa" : "Khóa lại";

  if (isLocked) {
    const ok = await confirmDialog({ title, message, confirmText });
    if (!ok) return;
  }

  const r = await runCommand(els.toggleBtn, cmd);
  if (r && r.ok) syncSoon(1500);
}

function onRefresh() {
  withBusy(els.refresh, async () => {
    const r = await sendCommand("sync");
    if (!r.ok) toast(r.msg || "Không thể đồng bộ", "error");
    await refreshState({ silent: false });
  });
}