"use client";

/**
 * Native date input with the booking-window bounds enforced at the control
 * level (`min`/`max`) *and* explained in words when violated (UI-UX §9).
 */
export default function DateField({
  id,
  label = "Date",
  value,
  min,
  max,
  onChange,
  onBlur,
  error,
  hint,
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="date"
        className="input-box"
        value={value}
        min={min}
        max={max}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy || undefined}
        onChange={(event) => onChange?.(event.target.value)}
        onBlur={onBlur}
      />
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
