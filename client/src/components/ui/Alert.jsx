import { CheckCircle2, CircleAlert, Info, TriangleAlert } from "lucide-react";

const TONE = {
  info: { className: "alert-info", Icon: Info, role: "status" },
  success: { className: "alert-success", Icon: CheckCircle2, role: "status" },
  warning: { className: "alert-warning", Icon: TriangleAlert, role: "alert" },
  error: { className: "alert-error", Icon: CircleAlert, role: "alert" },
};

/**
 * Inline banner (UI-UX §6.4). Errors/warnings are announced assertively
 * (`role="alert"`), info/success politely (`role="status"`).
 */
export default function Alert({
  variant = "info",
  title,
  children,
  action,
  onDismiss,
  className = "",
}) {
  const tone = TONE[variant] || TONE.info;
  const { Icon } = tone;

  return (
    <div
      className={`alert ${tone.className} items-start text-sm ${className}`}
      role={tone.role}
    >
      <Icon size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "mt-0.5" : ""}>{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="btn btn-ghost btn-xs"
          aria-label="Dismiss message"
        >
          ✕
        </button>
      )}
    </div>
  );
}
