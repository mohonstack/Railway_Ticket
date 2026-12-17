// "Recent searches" on /search — an external store over localStorage.
//
// Modelled exactly like the session store in `api.js`: localStorage only
// exists in the browser, so the value is exposed through
// useSyncExternalStore with an empty server snapshot. `""` means "not read
// yet" (hydration), which is distinct from "no history" (`[]`).

const KEY = "railsathi_recent_searches";
const LIMIT = 6;

let cacheSnapshot = null;
let cacheValue = null;

function read() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Stable string snapshot of the history (recomputed only when it changes). */
export function getRecentSnapshot() {
  if (typeof window === "undefined") return "";
  let next;
  try {
    next = window.localStorage.getItem(KEY) || "[]";
  } catch {
    next = "[]";
  }
  if (next !== cacheSnapshot) {
    cacheSnapshot = next;
    cacheValue = null;
  }
  return cacheSnapshot;
}

export function getRecentServerSnapshot() {
  return "";
}

export function subscribeRecent(callback) {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    getRecentSnapshot();
    callback();
  };
  window.addEventListener("storage", handler);
  window.addEventListener("railsathi:recent", handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener("railsathi:recent", handler);
  };
}

/** Parse a snapshot into a list of searches (memoised per snapshot string). */
export function parseRecent(snapshot) {
  const value = snapshot === undefined ? getRecentSnapshot() : snapshot;
  if (value === "") return null; // hydration — caller should show nothing yet
  if (value === cacheSnapshot && cacheValue !== null) return cacheValue;
  let list = [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  cacheValue = list;
  return list;
}

function notify() {
  window.dispatchEvent(new Event("railsathi:recent"));
}

/** Record a search (deduped by route+date, newest first, capped). */
export function addRecentSearch({ from, to, date, pax }) {
  if (typeof window === "undefined" || !from || !to || !date) return;
  const entry = { from, to, date, pax: Number(pax) || 1 };
  let list = [];
  try {
    list = read();
  } catch {
    list = [];
  }
  const next = [
    entry,
    ...list.filter((s) => !(s.from === entry.from && s.to === entry.to && s.date === entry.date)),
  ].slice(0, LIMIT);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable — history simply won't persist.
  }
  notify();
}

/** Drop one entry (used by a chip's remove affordance, if needed later). */
export function clearRecentSearches() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  notify();
}
