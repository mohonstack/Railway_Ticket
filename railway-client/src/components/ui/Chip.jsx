/**
 * Small selectable pill (quick picks, recent searches, filters).
 * Real button semantics + `aria-pressed`, so state is never colour-only.
 */
export default function Chip({
  selected = false,
  children,
  className = "",
  ...props
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={`btn btn-sm h-8 min-h-8 rounded-full border px-3 text-xs font-medium normal-case ${
        selected
          ? "border-primary bg-primary text-primary-content"
          : "border-base-300 bg-base-100 text-base-content hover:border-primary hover:text-primary"
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
