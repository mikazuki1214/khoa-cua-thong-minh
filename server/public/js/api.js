const TOKEN_KEY = "sd_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (token) headers["Authorization"] = "Bearer " + token;

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Mất kết nối server");
  }

  let data;
  try {
    data = await res.json();
  } catch {
    data = { ok: false, msg: "Phản hồi không hợp lệ từ server" };
  }

  if (res.status === 401 && !path.startsWith("/api/login")) {
    clearToken();
    window.dispatchEvent(new CustomEvent("sd:unauthorized"));
  }
  return data;
}

export const sendCommand = (cmd, args = {}) =>
  api("/api/command", { method: "POST", body: { cmd, args } });

let es = null;
let retryTimer = null;

export function connectStream(onMessage) {
  closeStream();
  const token = getToken();
  if (!token) return;
  es = new EventSource("/api/stream?token=" + encodeURIComponent(token));
  es.onmessage = (e) => {
    try {
      onMessage(JSON.parse(e.data));
    } catch {
      // ignore malformed frames
    }
  };
  es.onerror = () => {
    // EventSource retries on network drops; if fully closed (e.g. 401), recreate later
    if (es && es.readyState === EventSource.CLOSED && getToken()) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => connectStream(onMessage), 4000);
    }
  };
}

export function closeStream() {
  clearTimeout(retryTimer);
  if (es) {
    es.close();
    es = null;
  }
}