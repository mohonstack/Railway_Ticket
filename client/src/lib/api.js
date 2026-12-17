// Small fetch wrapper for the RailSathi API.
// - Base URL comes from NEXT_PUBLIC_API_URL (default http://localhost:4000/api)
// - Attaches `Authorization: Bearer <token>` from localStorage when present
// - Throws Error(message) built from the server's `{ error }` body on non-2xx

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api";

const TOKEN_KEY = "railsathi_token";
const USER_KEY = "railsathi_user";

export function getToken() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function notifySession() {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new Event("railsathi:session"));
  }
}

export function saveSession(token, user) {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Storage unavailable (private mode) — session simply won't persist.
  }
  notifySession();
}

export function clearSession() {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
  notifySession();
}

/**
 * Sign out: clear the local session immediately, then best-effort revoke
 * the Better Auth session server-side (`POST /better-auth/sign-out` with
 * the stored session token). A failed revoke must never block signing out —
 * the local credential is already gone either way.
 */
export function signOut() {
  const token = getToken();
  clearSession();
  if (!token || typeof fetch !== "function") return Promise.resolve();
  return fetch(`${API_URL}/better-auth/sign-out`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  }).catch(() => {
    // Network hiccup or legacy JWT (not a Better Auth session) — ignore.
  });
}

/**
 * The token to store after register/login: the Better Auth session token
 * is the credential every API call now validates; the legacy JWT is only
 * a fallback for older server responses.
 */
export function sessionTokenFrom(response) {
  return response?.betterAuthToken || response?.token || null;
}

// --- session as an external store (for useSyncExternalStore) --------------

let snapshotCache = null;
let parsedSnapshotKey = null;
let parsedUser = null;

/** Stable string snapshot of the session: "1|{user json}" or "0|". */
export function getSessionSnapshot() {
  if (typeof window === "undefined") return "";
  let token = null;
  let rawUser = null;
  try {
    token = window.localStorage.getItem(TOKEN_KEY);
    rawUser = window.localStorage.getItem(USER_KEY);
  } catch {
    // ignore
  }
  const next = `${token ? "1" : "0"}|${rawUser || ""}`;
  if (next !== snapshotCache) snapshotCache = next;
  return snapshotCache;
}

export function getSessionServerSnapshot() {
  return "";
}

export function subscribeSession(callback) {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    getSessionSnapshot();
    callback();
  };
  window.addEventListener("storage", handler);
  window.addEventListener("railsathi:session", handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener("railsathi:session", handler);
  };
}

/** Parse a snapshot (from getSessionSnapshot) into a user object or null. */
export function getSessionUser(snapshot) {
  const value = snapshot === undefined ? getSessionSnapshot() : snapshot;
  if (value === parsedSnapshotKey) return parsedUser;
  parsedSnapshotKey = value;
  parsedUser = null;
  const sep = value.indexOf("|");
  if (sep > 0 && value.slice(0, sep) === "1") {
    try {
      parsedUser = JSON.parse(value.slice(sep + 1) || "null");
    } catch {
      parsedUser = null;
    }
  }
  return parsedUser;
}

/** Returns the HTTP status attached to an error thrown by `api()`, if any. */
export function errorStatus(err) {
  if (err instanceof Error && typeof err.status === "number") return err.status;
  return undefined;
}

/**
 * @param {string} path  e.g. "/stations" or "/search?from=DHK"
 * @param {{ method?: "GET"|"POST"|"PATCH"|"PUT"|"DELETE", body?: unknown, token?: string|null }} [options]
 *        Pass `token: null` to force an unauthenticated request; omit to use
 *        the token stored in localStorage (if any).
 */
export async function api(path, options = {}) {
  const { method = "GET", body, token } = options;

  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const effectiveToken = token === undefined ? getToken() : token;
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new Error(`Could not reach the API. Is the server running on ${API_URL}?`);
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    let message = `Request failed (HTTP ${res.status})`;
    if (data && typeof data === "object" && typeof data.error === "string" && data.error.trim()) {
      message = data.error;
    }
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }

  return data;
}

/** URL-encode a query value. */
export function q(value) {
  return encodeURIComponent(value);
}
