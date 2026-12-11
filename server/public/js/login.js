import { api, setToken } from "./api.js";
import { withBusy } from "./ui.js";

let els = null;
let onSuccess = null;

export function init({ onSuccess: cb }) {
  onSuccess = cb;
  els = {
    form: document.getElementById("login-form"),
    username: document.getElementById("login-username"),
    password: document.getElementById("login-password"),
    error: document.getElementById("login-error"),
    btn: document.getElementById("login-btn"),
  };

  els.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    els.error.hidden = true;
    const username = els.username.value.trim();
    const password = els.password.value;
    if (!username) {
      showError("Vui lòng nhập tên đăng nhập");
      els.username.focus();
      return;
    }
    if (!password) return showError("Vui lòng nhập mật khẩu");

    const r = await withBusy(els.btn, () =>
      api("/api/login", { method: "POST", body: { username, password } })
    );
    if (!r) return;
    if (r.ok && r.token) {
      setToken(r.token);
      els.username.value = "";
      els.password.value = "";
      onSuccess({ username: r.username, role: r.role });
    } else {
      showError(r.msg || "Đăng nhập thất bại");
    }
  });
}

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = false;
  els.password.focus();
  els.password.select();
}

export function reset() {
  if (!els) return;
  els.username.value = "";
  els.password.value = "";
  els.error.hidden = true;
  els.username.focus();
}