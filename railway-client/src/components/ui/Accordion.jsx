import { ChevronDown } from "lucide-react";

/**
 * Disclosure list built on native `<details>/<summary>`: keyboard support,
 * `aria-expanded` and focus handling come from the platform, and the chevron
 * is decorative. Used for the homepage policy strip (UI-UX §4.1 §6).
 */
export default function Accordion({ items, className = "" }) {
  return (
    <div
      className={`divide-y divide-base-300 overflow-hidden rounded-xl border border-base-300 bg-base-100 ${className}`}
    >
      {items.map((item) => (
        <details key={item.title} className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium outline-none focus-visible:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary/40">
            <span>{item.title}</span>
            <ChevronDown
              size={18}
              className="muted shrink-0 transition-transform duration-200 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="muted px-4 pb-4 text-sm">{item.body}</div>
        </details>
      ))}
    </div>
  );
}
