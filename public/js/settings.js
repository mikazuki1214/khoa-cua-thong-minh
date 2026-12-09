import { api } from "./api.js";
import { store, refreshState, runCommand } from "./state.js";
import { icon, esc, toast, withBusy, confirmDialog, promptDialog, roleBadge, roleLabel } from "./ui.js";

const $ = (id) => document.getElementById(id);
let onLogout = null;
let usersBusy = false;

const isAdmin = () => store.me && (store.me.role === "admin" || store.me.role === "owner");
const isOwner = () => store.me && store.me.role === "owner";

export function init({ onLogout: cb }) {
  onLogout = cb;

  $("pin-door-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitPin("pin_door", $("pin-door-new"), $("pin-door-confirm"), $("btn-pin-door"));
  });

  $("pin-admin-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitPinAdmin();
  });

  $("app-pass-form").addEventListener("submit", onPassword);
  $("btn-restart").addEventListener("click", onRestart);
  $("btn-portal").addEventListener("click", onPortal);
  $("btn-sync").addEventListener("click", onSync);
  $("btn-logout").addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Đăng xuất",
      message: "Đăng xuất khỏi ứng dụng trên thiết bị này?",
      confirmText: "Đăng xuất",
      danger: true,
    });
    if (ok) onLogout();
  });

  $("user-add-form").addEventListener("submit", onUserAdd);
  $("users-list").addEventListener("click", onUsersClick);

  store.subscribe(applyRole);
  applyRole();
}

export function onShow() {
  applyRole();
  if (isAdmin()) loadUsers();
}

function applyRole() {
  const me = store.me;
  const admin = isAdmin();

  $("pin-door-form").hidden = !admin;
  $("pin-admin-form").hidden = !admin;
  $("app-pass-form").hidden = !admin;
  $("users-section").hidden = !admin;
  $("btn-restart").hidden = !admin;
  $("btn-portal").hidden = !admin;
  $("settings-user-note").hidden = admin || !me;

  const identity = $("settings-identity");
  identity.hidden = !me;
  if (me) {
    identity.textContent = `Đăng nhập với: ${me.username} (${roleLabel(me.role)})`;
  }
}

async function submitPin(cmd, newEl, confirmEl, btn) {
  const pin = newEl.value.trim();
  const confirm = confirmEl.value.trim();
  if (!/^\d{4,8}$/.test(pin)) {
    toast("PIN phải gồm 4–8 chữ số", "error");
    newEl.focus();
    return;
  }
  if (pin !== confirm) {
    toast("PIN nhập lại không khớp", "error");
    confirmEl.focus();
    return;
  }
  const r = await runCommand(btn, cmd, { pin, confirm });
  if (r && r.ok) {
    newEl.value = "";
    confirmEl.value = "";
  }
}

async function submitPinAdmin() {
  const oldEl = $("pin-admin-old");
  const newEl = $("pin-admin-new");
  const confirmEl = $("pin-admin-confirm");
  const oldPin = oldEl.value.trim();
  const pin = newEl.value.trim();
  const confirm = confirmEl.value.trim();
  if (!/^\d{4,8}$/.test(oldPin)) {
    toast("PIN admin hiện tại phải gồm 4–8 chữ số", "error");
    oldEl.focus();
    return;
  }
  if (!/^\d{4,8}$/.test(pin)) {
    toast("PIN phải gồm 4–8 chữ số", "error");
    newEl.focus();
    return;
  }
  if (pin !== confirm) {
    toast("PIN nhập lại không khớp", "error");
    confirmEl.focus();
    return;
  }
  const r = await runCommand($("btn-pin-admin"), "pin_admin", { pin, confirm, oldPin });
  if (r && r.ok) {
    oldEl.value = "";
    newEl.value = "";
    confirmEl.value = "";
  }
}

async function onPassword(e) {
  e.preventDefault();
  const current = $("pass-current").value;
  const next = $("pass-new").value;
  if (!current) {
    toast("Nhập mật khẩu hiện tại", "error");
    return;
  }
  if (next.length < 6 || next.length > 64) {
    toast("Mật khẩu mới cần 6–64 ký tự", "error");
    return;
  }
  const r = await withBusy($("btn-pass"), () =>
    api("/api/password", { method: "POST", body: { current, next } })
  );
  if (!r) return;
  if (r.ok) {
    toast(r.msg || "Đã đổi mật khẩu đăng nhập", "success");
    $("pass-current").value = "";
    $("pass-new").value = "";
  } else {
    toast(r.msg || "Không đổi được mật khẩu", "error");
  }
}

async function onRestart() {
  const ok = await confirmDialog({
    title: "Khởi động lại ESP32",
    message: "Thiết bị sẽ khởi động lại và ngoại tuyến trong giây lát. Tiếp tục?",
    confirmText: "Khởi động lại",
    danger: true,
  });
  if (!ok) return;
  await runCommand($("btn-restart"), "restart");
}

function onPortal() {
  runCommand($("btn-portal"), "wifi_portal");
}

async function onSync() {
  const r = await runCommand($("btn-sync"), "sync");
  if (r) await refreshState({ silent: false });
}

/* ---------- User management (admin only) ---------- */

async function loadUsers() {
  if (usersBusy || !isAdmin()) return;
  usersBusy = true;
  try {
    const r = await api("/api/users");
    if (!r.ok) {
      toast(r.msg || "Không tải được danh sách người dùng", "error");
      return;
    }
    renderUsers(r.users || []);
  } catch (e) {
    toast(e.message || "Mất kết nối server", "error");
  } finally {
    usersBusy = false;
  }
}

function renderUsers(users) {
  const list = $("users-list");
  const empty = $("users-empty");
  const ownerOpt = $("user-new-role").querySelector('option[value="owner"]');
  ownerOpt.hidden = !(isOwner() || !users.some((u) => u.role === "owner"));
  if (!users.length) {
    list.innerHTML = "";
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  const myName = store.me ? store.me.username : "";
  list.innerHTML = users
    .map((u) => {
      const created = u.createdAt ? new Date(u.createdAt).toLocaleDateString("vi-VN") : "—";
      const isSelf = u.username === myName;
      const protectedRow = u.role === "owner" || (u.role === "admin" && !isOwner());
      return `<div class="item-card user-row" data-username="${esc(u.username)}">
      <span class="item-ic c-slate">${icon("user")}</span>
      <div class="item-body">
        <div class="user-name-row"><span class="item-name">${esc(u.username)}</span>${roleBadge(u.role)}</div>
        <div class="item-sub">Tạo: ${esc(created)}${isSelf ? " · Bạn" : ""}</div>
      </div>
      <div class="user-actions">
        ${protectedRow ? "" : '<button class="btn btn-secondary btn-sm" data-act="reset" type="button">Đặt lại mật khẩu</button>'}
        ${isSelf || protectedRow ? "" : '<button class="btn btn-danger btn-sm" data-act="del" type="button">Xóa</button>'}
      </div>
    </div>`;
    })
    .join("");
}

async function onUserAdd(e) {
  e.preventDefault();
  if (!isAdmin()) return;
  const username = $("user-new-username").value.trim();
  const password = $("user-new-password").value;
  const role = $("user-new-role").value;
  if (!/^[a-z0-9_-]{3,20}$/.test(username)) {
    toast("Tên đăng nhập cần 3–20 ký tự: a–z, 0–9, _ hoặc -", "error");
    $("user-new-username").focus();
    return;
  }
  if (password.length < 6 || password.length > 64) {
    toast("Mật khẩu cần 6–64 ký tự", "error");
    $("user-new-password").focus();
    return;
  }
  const r = await withBusy($("btn-user-add"), () =>
    api("/api/users", { method: "POST", body: { username, password, role } })
  );
  if (!r) return;
  if (r.ok) {
    toast(r.msg || "Đã tạo tài khoản", "success");
    $("user-new-username").value = "";
    $("user-new-password").value = "";
    $("user-new-role").value = "user";
    loadUsers();
  } else {
    toast(r.msg || "Không tạo được tài khoản", "error");
  }
}

async function onUsersClick(e) {
  if (!isAdmin()) return;
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = btn.closest(".user-row");
  if (!row) return;
  const username = row.dataset.username;

  if (btn.dataset.act === "reset") {
    const next = await promptDialog({
      title: "Đặt lại mật khẩu",
      label: `Mật khẩu mới cho ${username} (6–64 ký tự)`,
      type: "password",
      maxLength: 64,
      validate: (v) => (v.length < 6 || v.length > 64 ? "Mật khẩu cần 6–64 ký tự" : null),
    });
    if (next == null) return;
    const r = await withBusy(btn, () =>
      api(`/api/users/${encodeURIComponent(username)}/password`, { method: "POST", body: { next } })
    );
    if (!r) return;
    toast(r.ok ? r.msg || "Đã đặt lại mật khẩu" : r.msg || "Không đặt lại được mật khẩu", r.ok ? "success" : "error");
  } else if (btn.dataset.act === "del") {
    const ok = await confirmDialog({
      title: "Xóa người dùng",
      message: `Xóa tài khoản ${username}? Người này sẽ không đăng nhập được nữa.`,
      confirmText: "Xóa",
      danger: true,
    });
    if (!ok) return;
    const r = await withBusy(btn, () =>
      api(`/api/users/${encodeURIComponent(username)}`, { method: "DELETE" })
    );
    if (!r) return;
    if (r.ok) {
      toast(r.msg || "Đã xóa người dùng", "success");
      loadUsers();
    } else {
      toast(r.msg || "Không xóa được người dùng", "error");
    }
  }
}