import { Label } from "./label";
import { cn } from "@/lib/utils";

/**
 * Label + control + hint/error wrapper with the SAME API as the shared
 * DaisyUI `Field` (UI-UX §6.2): the error line keeps `role="alert"` so
 * validation problems are announced; hints show only when there is no
 * error.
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
    <div className={cn("grid gap-2", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-muted-foreground text-xs">{hint}</p>
      ) : null}
    </div>
  );
}
