"use client";

import { Minus, Plus } from "lucide-react";

export const MIN_PASSENGERS = 1;
export const MAX_PASSENGERS = 4;

/**
 * 1–4 stepper (UI-UX §6.2). Buttons disable at the bounds, and the count is
 * announced politely through a visually-hidden live region so the visible
 * numeral can stay `aria-hidden` (no double reads).
 */
export default function PassengerCounter({
  id,
  label = "Passengers",
  value,
  onChange,
  onBlur,
  error,
  hint = "Up to 4 passengers per booking.",
}) {
  const count = Number.isFinite(value) ? value : MIN_PASSENGERS;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  const set = (next) => onChange?.(Math.max(MIN_PASSENGERS, Math.min(MAX_PASSENGERS, next)));

  return (
    <div>
      <span className="field-label" id={`${id}-label`}>
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy || undefined}
        data-invalid={error ? "true" : undefined}
        tabIndex={error ? -1 : undefined}
        className="flex h-10 items-center justify-between rounded-lg border border-base-300 bg-base-100 px-1"
      >
        <button
          type="button"
          className="btn btn-circle btn-ghost btn-sm h-7 min-h-7 w-7"
          aria-label="Remove one passenger"
          disabled={count <= MIN_PASSENGERS}
          onClick={() => set(count - 1)}
          onBlur={onBlur}
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <span aria-hidden="true" className="w-8 text-center text-sm font-semibold tabular-nums">
          {count}
        </span>
        <span className="sr-only" aria-live="polite">
          {count} passenger{count === 1 ? "" : "s"}
        </span>
        <button
          type="button"
          className="btn btn-circle btn-ghost btn-sm h-7 min-h-7 w-7"
          aria-label="Add one passenger"
          disabled={count >= MAX_PASSENGERS}
          onClick={() => set(count + 1)}
          onBlur={onBlur}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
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
