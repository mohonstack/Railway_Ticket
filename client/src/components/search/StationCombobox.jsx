"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, MapPin } from "lucide-react";

/**
 * Station picker implementing the WAI-ARIA combobox pattern (UI-UX §6.2).
 *
 * The input owns `aria-expanded` / `aria-activedescendant`; the popup is a
 * `listbox` of `option`s. ↑/↓ move the highlight, Enter commits, Esc closes,
 * and focus never leaves the input while picking (options swallow mousedown
 * so the popup can't blur itself shut). The station list is passed in —
 * fetching it is the caller's job (`useStations`).
 */
export default function StationCombobox({
  id,
  label,
  value = "",
  stations = [],
  loading = false,
  error = "",
  hint,
  onChange,
  onBlur,
  placeholder = "Type a station or code",
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const errorId = `${uid}-error`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef(null);

  const selected = stations.find((s) => s.code === value) || null;
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return stations;
    return stations.filter(
      (s) =>
        s.name.toLowerCase().includes(term) ||
        s.code.toLowerCase().includes(term) ||
        (s.city || "").toLowerCase().includes(term),
    );
  }, [stations, query]);

  const activeIndex = results.length === 0 ? 0 : Math.min(highlight, results.length - 1);

  // Close when focus or a pointer leaves the whole widget (keyboard Tab away,
  // click elsewhere) — not on every inner blur, or the popup would fight the
  // mouse. Leaving the widget is also the blur validation runs on (UI-UX §9.2).
  function handleFocusOut(event) {
    if (rootRef.current?.contains(event.relatedTarget)) return;
    setOpen(false);
    onBlur?.();
  }

  useEffect(() => {
    if (!open) return undefined;
    function handlePointerDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function openList() {
    setQuery("");
    setHighlight(0);
    setOpen(true);
  }

  function commit(station) {
    if (!station) return;
    onChange?.(station.code);
    setOpen(false);
    setQuery("");
    setHighlight(0);
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      if (results.length === 0) return;
      setHighlight((prev) => {
        const next = event.key === "ArrowDown" ? prev + 1 : prev - 1;
        return Math.max(0, Math.min(next, results.length - 1));
      });
      return;
    }
    if (event.key === "Enter") {
      if (open) {
        event.preventDefault();
        commit(results[activeIndex]);
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  const displayValue = open
    ? query
    : selected
      ? `${selected.name} (${selected.code})`
      : "";

  const describedBy = [hint ? hintId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={handleFocusOut}
    >
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <MapPin
          size={16}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
        />
        <input
          id={id}
          type="text"
          role="combobox"
          className="input-box pr-9 pl-8"
          placeholder={loading ? "Loading stations…" : placeholder}
          value={displayValue}
          autoComplete="off"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results.length > 0 ? `${listId}-${activeIndex}` : undefined}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy || undefined}
          disabled={loading}
          onChange={(event) => {
            setQuery(event.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onMouseDown={() => {
            if (!open) openList();
          }}
          onKeyDown={handleKeyDown}
        />
        <span className="absolute top-1/2 right-3 -translate-y-1/2">
          {loading && (
            <Loader2
              size={16}
              className="animate-spin text-muted"
              aria-hidden="true"
            />
          )}
        </span>
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-base-300 bg-base-100 py-1 shadow-lg"
        >
          {results.map((station, index) => {
            const active = index === activeIndex;
            return (
              <li
                key={station.code}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={station.code === value}
                className={`cursor-pointer px-3 py-2 text-sm ${
                  active ? "bg-primary/10" : ""
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => commit(station)}
              >
                <span className="font-medium">{station.name}</span>{" "}
                <span className="muted text-xs">
                  {station.code}
                  {station.city ? ` · ${station.city}` : ""}
                </span>
              </li>
            );
          })}
          {!loading && results.length === 0 && (
            <li
              role="option"
              aria-disabled="true"
              aria-selected="false"
              className="muted px-3 py-2 text-sm"
            >
              {error ? "Stations unavailable" : "No station matches"}
            </li>
          )}
        </ul>
      )}

      {hint && !error && (
        <p id={hintId} className="hint mt-1">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
