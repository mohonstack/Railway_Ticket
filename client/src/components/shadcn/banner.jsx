import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from "lucide-react";

import { Alert as AlertRoot, AlertDescription, AlertTitle } from "./alert";
import { Button } from "./button";
import { cn } from "@/lib/utils";

/**
 * Inline banner with the SAME API as the shared DaisyUI `Alert`
 * (`variant` info/success/warning/error, `title`, `action`, `onDismiss`),
 * rendered with shadcn/ui markup — admin pages swap the import and keep
 * every call site unchanged. Errors/warnings stay `role="alert"`,
 * info/success `role="status"` (UI-UX §6.4).
 */
const TONE = {
  info: { variant: "default", className: "", Icon: Info, role: "status" },
  success: {
    variant: "default",
    className:
      "border-emerald-300 bg-emerald-50 text-emerald-900 [&>svg]:text-emerald-600",
    Icon: CheckCircle2,
    role: "status",
  },
  warning: {
    variant: "default",
    className:
      "border-amber-300 bg-amber-50 text-amber-900 [&>svg]:text-amber-600",
    Icon: TriangleAlert,
    role: "alert",
  },
  error: { variant: "destructive", className: "", Icon: CircleAlert, role: "alert" },
};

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
    <AlertRoot
      role={tone.role}
      variant={tone.variant}
      className={cn(tone.className, className)}
    >
      <Icon aria-hidden="true" />
      {title && <AlertTitle>{title}</AlertTitle>}
      {children && <AlertDescription>{children}</AlertDescription>}
      {action && (
        <div className="col-start-2 mt-1 flex gap-2">{action}</div>
      )}
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="col-start-2 size-6 justify-self-end"
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          <X size={14} />
        </Button>
      )}
    </AlertRoot>
  );
}
