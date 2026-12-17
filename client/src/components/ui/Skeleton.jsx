/**
 * Shimmer placeholders (UI-UX §6.3). Always `aria-hidden` — the surrounding
 * container carries `aria-busy` so screen readers hear "loading" once.
 */
export function Skeleton({ className = "" }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-base-300 ${className}`}
    />
  );
}

/** Card-shaped skeleton (results, bookings, class cards). */
export function SkeletonCard({ className = "" }) {
  return (
    <div
      aria-hidden="true"
      className={`panel animate-pulse space-y-3 p-4 ${className}`}
    >
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-3 w-1/2" />
      <Skeleton className="h-3 w-2/3" />
    </div>
  );
}

/** Three stacked card skeletons — the standard list-loading state. */
export function SkeletonList({ count = 3, className = "" }) {
  return (
    <div aria-busy="true" aria-live="polite" className={`vstack ${className}`}>
      <span className="sr-only">Loading…</span>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}
