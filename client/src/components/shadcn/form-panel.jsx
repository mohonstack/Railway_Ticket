import { CircleAlert } from "lucide-react";

import { Alert, AlertDescription } from "./alert";
import { Button } from "./button";
import { Card, CardContent, CardHeader, CardTitle } from "./card";
import { cn } from "@/lib/utils";

/**
 * The admin form card with the SAME API as the shared DaisyUI
 * `FormPanel` (UI-UX §6.2): title, fields (children), an error banner and
 * the submit/cancel row. Pages keep their own validation and submit
 * logic — this only owns the shadcn shell.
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
    <form onSubmit={onSubmit} className={cn("vstack", className)}>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{title}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 px-4">
          {children}
          {error && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? (
                <span
                  className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                  aria-hidden="true"
                />
              ) : (
                submitLabel
              )}
            </Button>
            {onCancel && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCancel}
                disabled={busy}
              >
                Cancel
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
