import Alert from "./Alert";

/**
 * The admin form card: title, fields (children), an error banner and the
 * submit/cancel row in one place (UI-UX §6.2). Pages keep their own
 * validation and submit logic — this only owns the shell.
 *
 * `busy` swaps the submit label for a spinner and disables both buttons;
 * `onCancel` renders an optional secondary button (e.g. "Cancel edit").
 */
export default function FormPanel({
  title,
  onSubmit,
  busy = false,
  error = "",
  submitLabel = "Save",
  onCancel,
  children,
  className = "",
}) {
  return (
    <form onSubmit={onSubmit} className={`panel panel-tight vstack ${className}`}>
      <h2 className="section-title">{title}</h2>
      {children}
      {error && <Alert variant="error">{error}</Alert>}
      <div className="row">
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={busy}
        >
          {busy ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            submitLabel
          )}
        </button>
        {onCancel && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
