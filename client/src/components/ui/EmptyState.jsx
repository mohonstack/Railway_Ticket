import { Ticket } from "lucide-react";

/**
 * Icon + headline + explanation + CTA (UI-UX §7.2).
 * Never rendered while loading, never without a next action supplied by
 * the caller.
 */
export default function EmptyState({
  icon: Icon = Ticket,
  title,
  body,
  children,
  className = "",
}) {
  return (
    <div
      className={`panel flex flex-col items-center gap-3 px-6 py-10 text-center ${className}`}
    >
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon size={28} aria-hidden="true" />
      </span>
      <h2 className="text-base font-semibold">{title}</h2>
      {body && <p className="muted max-w-md text-sm">{body}</p>}
      {children && (
        <div className="mt-1 flex flex-wrap justify-center gap-3">{children}</div>
      )}
    </div>
  );
}
