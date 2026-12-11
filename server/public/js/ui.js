const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  card: '<rect x="3" y="5.5" width="18" height="13.5" rx="2.5"/><path d="M3 10h18"/><path d="M7 15h4"/>',
  finger:
    '<path d="M6 6.5a9 9 0 0 1 12 0"/><path d="M8 9.5a5.5 5.5 0 0 1 8 0"/><path d="M12 12.5v3a4 4 0 0 1-1.5 3.2"/><path d="M15.5 12.3v3.2a7 7 0 0 1-1 3.6"/><path d="M8.5 12.3v3a7.5 7.5 0 0 0 .8 3.4"/>',
  gear: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.3"/><circle cx="8" cy="17" r="2.3"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  unlock:
    '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.9-1"/>',
  door: '<rect x="6" y="3.5" width="12" height="17" rx="1.5"/><circle cx="14.5" cy="12" r="1"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4 2.5 20h19L12 4z"/><path d="M12 10v4.5"/><path d="M12 17.2v.1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5"/><path d="m16 7 2.5 2.5M13.5 9.5 16 12"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4h-4"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="m6.5 7 1 13h9l1-13"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  wifi: '<path d="M2.5 9a15 15 0 0 1 19 0"/><path d="M5.5 12.5a10 10 0 0 1 13 0"/><path d="M8.5 16a5.5 5.5 0 0 1 7 0"/><path d="M12 19v.1"/>',
  logout: '<path d="M14 4H6v16h8"/><path d="M10 12h11"/><path d="m18 8 4 4-4 4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  dot: '<circle cx="12" cy="12" r="4.5"/>',
};

export function icon(name, cls = "") {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.dot}</svg>`;
}

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

const dtf = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
export const fmtTime = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? "—" : dtf.format(d);
};

export function relTime(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return "vừa xong";
  if (s < 3600) return Math.floor(s / 60) + " phút trước";
  if (s < 86400) return Math.floor(s / 3600) + " giờ trước";
  return fmtTime(ts);
}

export function fmtUptime(sec) {
  sec = Math.floor(Number(sec) || 0);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} ngày ${h} giờ`;
  if (h) return `${h} giờ ${m} phút`;
  if (m) return `${m} phút`;
  return `${sec % 60} giây`;
}

export function toast(msg, type = "info") {
  const root = document.getElementById("toast-root");
  const el = document.createElement("div");
  el.className = "toast toast-" + type;
  el.setAttribute("role", "status");
  const ic = type === "success" ? "check" : type === "error" ? "alert" : "dot";
  el.innerHTML = `${icon(ic)}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  while (root.children.length > 4) root.firstChild.remove();
  const timer = setTimeout(dismiss, 4000);
  el.addEventListener("click", dismiss);
  function dismiss() {
    clearTimeout(timer);
    el.classList.add("out");
    setTimeout(() => el.remove(), 250);
  }
}

export async function withBusy(btn, fn) {
  const prev = btn ? btn.disabled : false;
  if (btn) {
    btn.disabled = true;
    btn.classList.add("loading");
  }
  try {
    return await fn();
  } catch (e) {
    toast(e.message || "Có lỗi xảy ra", "error");
    return null;
  } finally {
    if (btn) {
      btn.disabled = prev;
      btn.classList.remove("loading");
    }
  }
}

function openModal(build) {
  return new Promise((resolve) => {
    const root = document.getElementById("modal-root");
    root.innerHTML = "";
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    const box = document.createElement("div");
    box.className = "modal";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    overlay.appendChild(box);
    root.appendChild(overlay);

    const close = (val) => {
      document.removeEventListener("keydown", onKey);
      overlay.classList.add("out");
      setTimeout(() => overlay.remove(), 200);
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === "Escape") close(null);
    };
    document.addEventListener("keydown", onKey);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });

    build(box, close);
    requestAnimationFrame(() => overlay.classList.add("in"));
    const focusEl = box.querySelector("input") || box.querySelector('[data-act="ok"]');
    if (focusEl) focusEl.focus();
  });
}

export function confirmDialog({
  title = "Xác nhận",
  message = "",
  confirmText = "Xác nhận",
  cancelText = "Hủy",
  danger = false,
} = {}) {
  return openModal((box, close) => {
    box.innerHTML = `
      <h3 class="modal-title">${esc(title)}</h3>
      ${message ? `<p class="modal-msg">${esc(message)}</p>` : ""}
      <div class="modal-actions">
        <button class="btn btn-secondary" data-act="cancel" type="button">${esc(cancelText)}</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-act="ok" type="button">${esc(confirmText)}</button>
      </div>`;
    box.querySelector('[data-act="cancel"]').addEventListener("click", () => close(false));
    box.querySelector('[data-act="ok"]').addEventListener("click", () => close(true));
  }).then((v) => v === true);
}

export function promptDialog({ title = "Nhập tên", label = "Tên", value = "", maxLength = 16, type = "text", validate } = {}) {
  return openModal((box, close) => {
    box.innerHTML = `
      <h3 class="modal-title">${esc(title)}</h3>
      <label class="field-label" for="modal-input">${esc(label)}</label>
      <input id="modal-input" class="input" type="${type === "password" ? "password" : "text"}" ${type === "password" ? 'autocomplete="new-password"' : ""} maxlength="${maxLength}" value="${esc(value)}">
      <p class="modal-error" hidden></p>
      <div class="modal-actions">
        <button class="btn btn-secondary" data-act="cancel" type="button">Hủy</button>
        <button class="btn btn-primary" data-act="ok" type="button">Lưu</button>
      </div>`;
    const input = box.querySelector("#modal-input");
    const err = box.querySelector(".modal-error");
    const submit = () => {
      const v = input.value.trim();
      const problem = validate ? validate(v) : v ? null : "Không được để trống";
      if (problem) {
        err.textContent = problem;
        err.hidden = false;
        input.focus();
        return;
      }
      close(v);
    };
    box.querySelector('[data-act="cancel"]').addEventListener("click", () => close(null));
    box.querySelector('[data-act="ok"]').addEventListener("click", submit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") submit();
    });
  });
}

export const nameValidator = (v) =>
  !v ? "Không được để trống" : v.length > 16 ? "Tên tối đa 16 ký tự" : null;

export const roleLabel = (role) =>
  role === "owner" ? "Chủ hệ thống" : role === "admin" ? "Admin" : "Người dùng";

export const roleBadge = (role) =>
  `<span class="role-badge ${role === "owner" ? "role-owner" : role === "admin" ? "role-admin" : "role-user"}">${roleLabel(role)}</span>`;