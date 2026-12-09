import { api, sendCommand } from "./api.js";
import { toast, withBusy } from "./ui.js";

export const store = {
  online: false,
  state: null,
  stateAt: 0,
  me: null,
  _subs: new Set(),
  set(patch) {
    Object.assign(this, patch);
    this._subs.forEach((f) => f(this));
  },
  subscribe(f) {
    this._subs.add(f);
    return () => this._subs.delete(f);
  },
};

export async function refreshState({ silent = true } = {}) {
  try {
    const d = await api("/api/state");
    if (d.ok) store.set({ online: d.online, state: d.state, stateAt: d.stateAt });
  } catch (e) {
    if (!silent) toast(e.message || "Mất kết nối server", "error");
  }
}

let syncTimer = null;
export function syncSoon(delay = 1000) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      await sendCommand("sync");
    } catch {
      // device may be busy; state fetch below still helps
    }
    await refreshState();
  }, delay);
}

export async function runCommand(btn, cmd, args = {}, { toastOnOk = true } = {}) {
  return withBusy(btn, async () => {
    const r = await sendCommand(cmd, args);
    if (r.ok) {
      if (toastOnOk && r.msg) toast(r.msg, "success");
    } else {
      toast(r.msg || "Lệnh thất bại", "error");
    }
    return r;
  });
}