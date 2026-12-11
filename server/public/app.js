import { api, getToken, clearToken, connectStream, closeStream } from "./js/api.js";
import { store, refreshState } from "./js/state.js";
import { icon, toast, roleLabel } from "./js/ui.js";
import * as login from "./js/login.js";
import * as dashboard from "./js/dashboard.js";
import * as history from "./js/history.js";
import * as cards from "./js/cards.js";
import * as fingers from "./js/fingers.js";
import * as settings from "./js/settings.js";

const ROUTES = ["dashboard", "history", "cards", "fingers", "settings"];
const MODULES = { dashboard, history, cards, fingers, settings };
let adminRefreshTimer = null;

function injectIcons() {
  document.querySelectorAll("[data-ic]").forEach((el) => {
    el.innerHTML = icon(el.dataset.ic);
  });
}

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, "");
  return ROUTES.includes(name) ? name : "dashboard";
}

function route() {
  if (!getToken()) return;
  const name = currentRoute();
  ROUTES.forEach((r) => {
    const view = document.getElementById("view-" + r);
    if (view) view.classList.toggle("active", r === name);
  });
  document.querySelectorAll(".nav-item[data-route]").forEach((btn) => {
    const active = btn.dataset.route === name;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  const mod = MODULES[name];
  if (mod && mod.onShow) mod.onShow();
  window.scrollTo(0, 0);
}

function showLogin() {
  closeStream();
  document.getElementById("app-shell").hidden = true;
  document.getElementById("view-login").hidden = false;
  login.reset();
}

function enterApp(me) {
  document.getElementById("view-login").hidden = true;
  document.getElementById("app-shell").hidden = false;
  if (me && me.username) {
    store.set({ me: { username: me.username, role: me.role } });
    refreshModules();
  } else {
    loadMe();
  }
  route();
  refreshState();
  connectStream(onStream);
}

async function loadMe() {
  try {
    const r = await api("/api/me");
    if (r.ok) {
      store.set({ me: { username: r.username, role: r.role } });
      refreshModules();
    }
  } catch {
    // offline boot: identity stays unknown (read-only) until next refresh
  }
}

function refreshModules() {
  const mod = MODULES[currentRoute()];
  if (mod && mod.onShow) mod.onShow();
}

function updateIdentity() {
  const chip = document.getElementById("user-chip");
  const me = store.me;
  chip.hidden = !me;
  if (!me) return;
  document.getElementById("user-chip-name").textContent = me.username;
  const roleEl = document.getElementById("user-chip-role");
  roleEl.className = "role-badge " + (me.role === "owner" ? "role-owner" : me.role === "admin" ? "role-admin" : "role-user");
  roleEl.textContent = roleLabel(me.role);
}

function logout() {
  clearToken();
  closeStream();
  clearTimeout(adminRefreshTimer);
  store.set({ online: false, state: null, stateAt: 0, me: null });
  history.reset();
  if (location.hash) window.history.replaceState(null, "", location.pathname);
  showLogin();
}

function onStream(msg) {
  if (!msg || !msg.kind) return;
  switch (msg.kind) {
    case "state":
      store.set({ state: msg.data, stateAt: Date.now() });
      break;
    case "online":
      store.set({ online: !!msg.data });
      if (msg.data) refreshState();
      break;
    case "event":
      history.onEvent(msg.data);
      break;
    case "admin": {
      const d = msg.data || {};
      if (d.msg) toast(d.msg, d.ok ? "success" : "error");
      clearTimeout(adminRefreshTimer);
      adminRefreshTimer = setTimeout(() => refreshState(), 800);
      break;
    }
  }
}

function boot() {
  injectIcons();

  login.init({ onSuccess: enterApp });
  dashboard.init();
  history.init();
  cards.init();
  fingers.init();
  settings.init({ onLogout: logout });

  document.querySelectorAll(".nav-item[data-route]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.hash = "#/" + btn.dataset.route;
    });
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("sd:unauthorized", logout);
  store.subscribe(updateIdentity);
  updateIdentity();

  if (getToken()) enterApp();
  else showLogin();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
}

boot();