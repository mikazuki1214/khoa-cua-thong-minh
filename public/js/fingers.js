import { store, runCommand, syncSoon } from "./state.js";
import { icon, esc, toast, confirmDialog, promptDialog, nameValidator } from "./ui.js";

let els = null;

const isAdmin = () => store.me && (store.me.role === "admin" || store.me.role === "owner");

export function init() {
  els = {
    list: document.getElementById("fp-list"),
    empty: document.getElementById("fp-empty"),
    count: document.getElementById("fp-count"),
    enroll: document.getElementById("fp-enroll"),
    form: document.getElementById("fp-add-form"),
    idInput: document.getElementById("fp-id"),
    addBtn: document.getElementById("btn-fp-add"),
    note: document.getElementById("fp-note"),
    readonly: document.getElementById("fp-readonly"),
  };
  els.form.addEventListener("submit", onAdd);
  els.list.addEventListener("click", onListClick);
  els.list.addEventListener("change", onToggle);
  store.subscribe(render);
  render();
}

function render() {
  const admin = isAdmin();
  els.form.hidden = !admin;
  els.note.hidden = !admin;
  els.readonly.hidden = admin;

  const fingers = store.state && store.state.fingers;
  els.count.textContent = Array.isArray(fingers) ? `${fingers.length}/127` : "—";

  const en = store.state && store.state.enroll;
  const active = !!(en && en.active);
  els.enroll.hidden = !active;
  if (active) {
    els.enroll.innerHTML = `${icon("finger")}<span>Đang thêm vân tay ID ${en.id} — đặt ngón tay lên cảm biến (giai đoạn ${en.stage})</span>`;
  }

  if (!Array.isArray(fingers) || fingers.length === 0) {
    els.list.innerHTML = "";
    els.empty.hidden = false;
    els.empty.textContent = store.state
      ? admin
        ? "Chưa có vân tay nào. Nhập ID rồi bấm “Thêm vân tay”."
        : "Chưa có vân tay nào."
      : "Chưa có dữ liệu thiết bị. Vào Tổng quan và bấm đồng bộ trạng thái.";
    return;
  }
  els.empty.hidden = true;
  els.list.innerHTML = fingers
    .map((f) => {
      const actions = admin
        ? `<label class="switch">
        <input type="checkbox" data-act="toggle" ${f.enabled ? "checked" : ""} aria-label="Bật tắt vân tay ID ${f.id}">
        <span class="track"></span>
      </label>
      <button class="icon-btn" data-act="rename" aria-label="Đổi tên vân tay ID ${f.id}" title="Đổi tên">${icon("edit")}</button>
      <button class="icon-btn danger" data-act="remove" aria-label="Xóa vân tay ID ${f.id}" title="Xóa vân tay">${icon("trash")}</button>`
        : `<span class="badge state-badge ${f.enabled ? "badge-on" : ""}">${f.enabled ? "Bật" : "Tắt"}</span>`;
      return `<div class="item-card" data-id="${f.id}">
      <span class="item-ic c-cyan">#${f.id}</span>
      <div class="item-body">
        <div class="item-name">${esc(f.name || "Chưa đặt tên")}</div>
        <div class="item-sub">Vân tay ID ${f.id}</div>
      </div>
      ${actions}
    </div>`;
    })
    .join("");
}

async function onAdd(e) {
  e.preventDefault();
  if (!isAdmin()) return;
  const id = Number(els.idInput.value);
  if (!Number.isInteger(id) || id < 1 || id > 127) {
    toast("ID vân tay phải là số nguyên từ 1 đến 127", "error");
    els.idInput.focus();
    return;
  }
  if ((store.state?.fingers || []).some((f) => f.id === id)) {
    toast(`ID ${id} đã tồn tại, hãy chọn ID khác`, "error");
    return;
  }
  const r = await runCommand(els.addBtn, "fp_add", { id }, { toastOnOk: false });
  if (r && r.ok) {
    toast(r.msg || "Đặt ngón tay lên cảm biến để bắt đầu thêm vân tay", "info");
    els.idInput.value = "";
    syncSoon(1500);
  }
}

async function onListClick(e) {
  if (!isAdmin()) return;
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = btn.closest(".item-card");
  if (!row) return;
  const id = Number(row.dataset.id);
  const finger = (store.state?.fingers || []).find((f) => f.id === id);

  if (btn.dataset.act === "rename") {
    const name = await promptDialog({
      title: "Đổi tên vân tay",
      label: `Tên vân tay ID ${id} (1–16 ký tự)`,
      value: finger?.name || "",
      maxLength: 16,
      validate: nameValidator,
    });
    if (name == null) return;
    const r = await runCommand(btn, "fp_name", { id, name });
    if (r && r.ok) syncSoon(1000);
  } else if (btn.dataset.act === "remove") {
    const ok = await confirmDialog({
      title: "Xóa vân tay",
      message: `Xóa vân tay ID ${id}${finger?.name ? ` (${finger.name})` : ""}?`,
      confirmText: "Xóa vân tay",
      danger: true,
    });
    if (!ok) return;
    const r = await runCommand(btn, "fp_remove", { id });
    if (r && r.ok) syncSoon(1000);
  }
}

async function onToggle(e) {
  if (!isAdmin()) return;
  const input = e.target.closest('input[data-act="toggle"]');
  if (!input) return;
  const row = input.closest(".item-card");
  if (!row) return;
  const id = Number(row.dataset.id);
  const enabled = input.checked;
  input.disabled = true;
  const r = await runCommand(null, "fp_enable", { id, enabled });
  input.disabled = false;
  if (r && r.ok) syncSoon(1000);
  else input.checked = !enabled;
}