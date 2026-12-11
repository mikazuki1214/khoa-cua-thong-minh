import { api } from "./api.js";
import { icon, esc, fmtTime, toast } from "./ui.js";

const TYPE_META = {
  unlock: { label: "Mở khóa", color: "green", ic: "unlock" },
  lock: { label: "Đã khóa", color: "slate", ic: "lock" },
  door_open: { label: "Cửa mở", color: "cyan", ic: "door" },
  door_close: { label: "Cửa đóng", color: "slate", ic: "door" },
  denied: { label: "Từ chối truy cập", color: "red", ic: "x" },
  warning: { label: "Cảnh báo cửa mở lâu", color: "amber", ic: "alert" },
  card_added: { label: "Thêm thẻ", color: "cyan", ic: "card" },
  card_removed: { label: "Xóa thẻ", color: "slate", ic: "card" },
  fp_added: { label: "Thêm vân tay", color: "cyan", ic: "finger" },
  fp_removed: { label: "Xóa vân tay", color: "slate", ic: "finger" },
  pin_changed: { label: "Đổi PIN", color: "amber", ic: "key" },
  boot: { label: "Khởi động", color: "slate", ic: "power" },
  admin: { label: "Quản trị", color: "cyan", ic: "gear" },
};

const CHIPS = [
  ["all", "Tất cả"],
  ["unlock", "Mở khóa"],
  ["lock", "Khóa"],
  ["denied", "Từ chối"],
  ["warning", "Cảnh báo"],
  ["admin", "Quản trị"],
  ["other", "Khác"],
];
const MAIN_TYPES = new Set(["unlock", "lock", "denied", "warning", "admin"]);

let els = null;
let events = [];
let filter = "all";
let hasMore = false;
let lastId = null;
let loaded = false;
let loading = false;
const seen = new Set();

export function init() {
  els = {
    chips: document.getElementById("history-chips"),
    list: document.getElementById("history-list"),
    empty: document.getElementById("history-empty"),
    more: document.getElementById("btn-more"),
  };
  els.more.addEventListener("click", () => load(false));
  renderChips();
}

export function onShow() {
  if (!loaded && !loading) load(true);
  else render();
}

export function reset() {
  events = [];
  seen.clear();
  filter = "all";
  hasMore = false;
  lastId = null;
  loaded = false;
  if (els) {
    renderChips();
    render();
  }
}

function matches(ev, f = filter) {
  if (f === "all") return true;
  if (f === "other") return !MAIN_TYPES.has(ev.type);
  return ev.type === f;
}

function renderChips() {
  els.chips.innerHTML = CHIPS.map(
    ([key, label]) =>
      `<button class="chip ${key === filter ? "active" : ""}" data-filter="${key}" role="tab" aria-selected="${key === filter}">${label}</button>`
  ).join("");
  els.chips.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (chip.dataset.filter === filter) return;
      filter = chip.dataset.filter;
      renderChips();
      load(true);
    });
  });
}

async function load(resetPage) {
  if (loading) return;
  loading = true;
  const f = filter;
  if (resetPage) {
    events = [];
    seen.clear();
    lastId = null;
    render();
  }
  els.more.disabled = true;
  els.more.classList.add("loading");
  try {
    const params = new URLSearchParams({ limit: "50" });
    if (f !== "all" && f !== "other") params.set("type", f);
    if (!resetPage && lastId != null) params.set("before", String(lastId));
    const d = await api("/api/events?" + params.toString());
    if (!d.ok) throw new Error(d.msg || "Không tải được lịch sử");
    const raw = Array.isArray(d.events) ? d.events : [];
    if (raw.length) lastId = raw[raw.length - 1].id;
    hasMore = !!d.hasMore;
    for (const ev of raw) {
      if (ev.uid && seen.has(ev.uid)) continue;
      if (ev.uid) seen.add(ev.uid);
      if (matches(ev, f)) events.push(ev);
    }
    loaded = true;
    render();
  } catch (e) {
    toast(e.message || "Mất kết nối server", "error");
  } finally {
    loading = false;
    els.more.disabled = false;
    els.more.classList.remove("loading");
    if (filter !== f) load(true);
  }
}

export function onEvent(ev) {
  if (!ev || !ev.type) return;
  if (ev.uid && seen.has(ev.uid)) return;
  if (ev.uid) seen.add(ev.uid);
  if (!loaded) return;
  if (matches(ev)) {
    events.unshift(ev);
    if (isActive()) render();
  }
}

function isActive() {
  const view = document.getElementById("view-history");
  return view && view.classList.contains("active");
}

function rowHtml(ev) {
  const m = TYPE_META[ev.type] || { label: ev.type, color: "slate", ic: "dot" };
  const sub = [ev.method, ev.detail].filter(Boolean).map(esc).join(" — ");
  return `<div class="event-row">
    <span class="event-ic c-${m.color}">${icon(m.ic)}</span>
    <div class="event-body">
      <div class="event-label">${esc(m.label)}</div>
      ${sub ? `<div class="event-sub">${sub}</div>` : ""}
    </div>
    <time class="event-time">${esc(fmtTime(ev.ts))}</time>
  </div>`;
}

function render() {
  els.list.innerHTML = events.map(rowHtml).join("");
  els.empty.hidden = !loaded || events.length > 0;
  els.more.hidden = !hasMore;
}