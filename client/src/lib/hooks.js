"use client";

// Shared client hooks. All state updates happen from promise callbacks or
// render-time derivation — never synchronously inside an effect body — which
// keeps us compliant with the react-hooks/set-state-in-effect rule.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  api,
  getSessionServerSnapshot,
  getSessionSnapshot,
  getSessionUser,
  subscribeSession,
} from "./api";
import {
  getRecentServerSnapshot,
  getRecentSnapshot,
  parseRecent,
  subscribeRecent,
} from "./recentSearches";

/**
 * The raw session snapshot plus whether localStorage has been read yet.
 *
 * The server snapshot is `""`, which never occurs client-side, so `hydrated`
 * lets callers tell "not read yet" apart from "definitely signed out" — that
 * avoids redirecting during the hydration render.
 */
export function useSessionState() {
  const snapshot = useSyncExternalStore(
    subscribeSession,
    getSessionSnapshot,
    getSessionServerSnapshot,
  );
  return { user: getSessionUser(snapshot), hydrated: snapshot !== "" };
}

/** The signed-in user (or null), kept in sync with localStorage. */
export function useSession() {
  return useSessionState().user;
}

/**
 * The public station list for the search combobox.
 * Returns `{ stations, loading, error, status, reload }`; `stations` is
 * always an array so callers never guard against `null`.
 */
export function useStations() {
  const { data, loading, error, status, reload } = useFetch("/stations");
  const stations = Array.isArray(data?.stations) ? data.stations : [];
  return { stations, loading, error, status, reload };
}

/**
 * Recent searches (newest first). `[]` during hydration and when empty —
 * callers treat an empty list as "hide the section" (UI-UX §7.2).
 */
export function useRecentSearches() {
  const snapshot = useSyncExternalStore(
    subscribeRecent,
    getRecentSnapshot,
    getRecentServerSnapshot,
  );
  return parseRecent(snapshot) ?? [];
}

/**
 * GET `path` and expose the result keyed by that path.
 *
 * - `loading` is derived (path !== last successful path), so no synchronous
 *   setState is needed when a request starts.
 * - `fallbackPath` is tried when the primary path fails (used for the trains
 *   list endpoint).
 * - `keepPreviousData` retains the last successful payload **for the same
 *   path** when a reload fails, so an error banner never wipes the list that
 *   is already on screen (UI-UX §4.3).
 * - `reload()` re-runs the request (call it from event handlers).
 */
export function useFetch(path, options = {}) {
  const { fallbackPath, keepPreviousData = false } = options;
  const [state, setState] = useState({
    key: null,
    data: null,
    error: "",
    status: undefined,
  });

  // Written as a promise chain (not async/await) so the linter can see that
  // every setState happens inside a callback, never synchronously.
  const load = useCallback(() => {
    if (!path) return Promise.resolve();
    return api(path).then(
      (res) => {
        setState({ key: path, data: res, error: "", status: 200 });
      },
      (err) => {
        if (!fallbackPath) {
          setState((prev) => ({
            key: path,
            data: keepPreviousData && prev.key === path ? prev.data : null,
            error: err.message,
            status: err.status,
          }));
          return;
        }
        api(fallbackPath).then(
          (res) => {
            setState({ key: path, data: res, error: "", status: 200 });
          },
          (fallbackErr) => {
            setState((prev) => ({
              key: path,
              data: keepPreviousData && prev.key === path ? prev.data : null,
              error: fallbackErr.message,
              status: fallbackErr.status,
            }));
          },
        );
      },
    );
  }, [path, fallbackPath, keepPreviousData]);

  useEffect(() => {
    if (!path) return undefined;
    load();
    return undefined;
  }, [path, load]);

  const ready = state.key === path;
  return {
    data: ready ? state.data : null,
    error: ready ? state.error : "",
    status: ready ? state.status : undefined,
    loading: Boolean(path) && !ready,
    reload: load,
  };
}
