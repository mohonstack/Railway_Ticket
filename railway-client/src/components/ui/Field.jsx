/**
 * Label + control + hint/error wrapper used by every admin form
 * (UI-UX §6.2). The error line renders with `role="alert"` so validation
 * problems are announced; hints show only when there is no error.
 */
export default function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className = "",
}) {
  return (
    <div className={className}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="hint mt-1">{hint}</p>
      ) : null}
    </div>
  );
}
