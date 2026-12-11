import { store, runCommand, syncSoon } from "./state.js";
import { icon, esc, toast, confirmDialog, promptDialog, nameValidator } from "./ui.js";

let els = null;

const isAdmin = () => store.me && (store.me.role === "admin" || store.me.role === "owner");

export function init() {
  els = {
    list: document.getElementById("cards-list"),
    empty: document.getElementById("cards-empty"),
    count: document.getElementById("cards-count"),
    add: document.getElementById("btn-card-add"),
    note: document.getElementById("cards-note"),
    readonly: document.getElementById("cards-readonly"),
  };
  els.add.addEventListener("click", onAdd);
  els.list.addEventListener("click", onListClick);
  els.list.addEventListener("change", onToggle);
  store.subscribe(render);
  render();
}

function render() {
  const admin = isAdmin();
  els.add.hidden = !admin;
  els.note.hidden = !admin;
  els.readonly.hidden = admin;

  const cards = store.state && store.state.cards;
  els.count.textContent = Array.isArray(cards) ? `${cards.length}/100` : "—";
  if (!Array.isArray(cards) || cards.length === 0) {
    els.list.innerHTML = "";
    els.empty.hidden = false;
    els.empty.textContent = store.state
      ? admin
        ? "Chưa có thẻ từ nào. Bấm “Thêm thẻ” rồi đưa thẻ mới vào đầu đọc."
        : "Chưa có thẻ từ nào."
      : "Chưa có dữ liệu thiết bị. Vào Tổng quan và bấm đồng bộ trạng thái.";
    return;
  }
  els.empty.hidden = true;
  els.list.innerHTML = cards
    .map((c) => {
      const actions = admin
        ? `<label class="switch">
        <input type="checkbox" data-act="toggle" ${c.enabled ? "checked" : ""} aria-label="Bật tắt thẻ ${esc(c.uid)}">
        <span class="track"></span>
      </label>
      <button class="icon-btn" data-act="rename" aria-label="Đổi tên thẻ ${esc(c.uid)}" title="Đổi tên">${icon("edit")}</button>
      <button class="icon-btn danger" data-act="remove" aria-label="Xóa thẻ ${esc(c.uid)}" title="Xóa thẻ">${icon("trash")}</button>`
        : `<span class="badge state-badge ${c.enabled ? "badge-on" : ""}">${c.enabled ? "Bật" : "Tắt"}</span>`;
      return `<div class="item-card" data-uid="${esc(c.uid)}">
      <span class="item-ic c-cyan">${icon("card")}</span>
      <div class="item-body">
        <div class="item-name">${esc(c.name || "Chưa đặt tên")}</div>
        <div class="item-sub mono">${esc(c.uid)}</div>
      </div>
      ${actions}
    </div>`;
    })
    .join("");
}

async function onAdd() {
  if (!isAdmin()) return;
  const r = await runCommand(els.add, "card_add", {}, { toastOnOk: false });
  if (r && r.ok) {
    toast(r.msg || "Đưa thẻ vào đầu đọc để quét...", "info");
    syncSoon(1000);
  }
}

async function onListClick(e) {
  if (!isAdmin()) return;
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = btn.closest(".item-card");
  if (!row) return;
  const uid = row.dataset.uid;
  const card = (store.state?.cards || []).find((c) => c.uid === uid);

  if (btn.dataset.act === "rename") {
    const name = await promptDialog({
      title: "Đổi tên thẻ",
      label: `Tên thẻ ${uid} (1–16 ký tự)`,
      value: card?.name || "",
      maxLength: 16,
      validate: nameValidator,
    });
    if (name == null) return;
    const r = await runCommand(btn, "card_name", { uid, name });
    if (r && r.ok) syncSoon(1000);
  } else if (btn.dataset.act === "remove") {
    const ok = await confirmDialog({
      title: "Xóa thẻ",
      message: `Xóa thẻ ${uid}${card?.name ? ` (${card.name})` : ""}? Thẻ này sẽ không mở được cửa nữa.`,
      confirmText: "Xóa thẻ",
      danger: true,
    });
    if (!ok) return;
    const r = await runCommand(btn, "card_remove", { uid });
    if (r && r.ok) syncSoon(1000);
  }
}

async function onToggle(e) {
  if (!isAdmin()) return;
  const input = e.target.closest('input[data-act="toggle"]');
  if (!input) return;
  const row = input.closest(".item-card");
  if (!row) return;
  const uid = row.dataset.uid;
  const enabled = input.checked;
  input.disabled = true;
  const r = await runCommand(null, "card_enable", { uid, enabled });
  input.disabled = false;
  if (r && r.ok) syncSoon(1000);
  else input.checked = !enabled;
}