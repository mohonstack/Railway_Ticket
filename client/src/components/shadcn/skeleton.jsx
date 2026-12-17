import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * shadcn/ui Skeleton (JSX port). Uses `bg-muted` (a light fill in the
 * RailSathi token map) — shadcn's default `bg-accent` would render as a
 * solid dark-teal block with this project's palette.
 */
function Skeleton({ className, ...props }) {
  return (
    <div
      data-slot="skeleton"
      className={cn("bg-muted animate-pulse rounded-md", className)}
      {...props}
    />
  );
}

export { Skeleton };
