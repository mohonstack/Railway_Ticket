"use client";

import { ArrowRight, Clock3 } from "lucide-react";

import { money } from "@/lib/format";

/**
 * Popular-route card (UI-UX §4.1 §3). Selecting it prefills the search
 * widget instead of navigating — the user still confirms date and passengers.
 * Times/fares are indicative; the results page shows server-computed values.
 */
export default function RouteCard({ route, onSelect }) {
  return (
    <article className="panel panel-pad flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold leading-6">
          {route.fromName}{" "}
          <span className="text-secondary" aria-hidden="true">
            →
          </span>{" "}
          <span className="sr-only">to </span>
          {route.toName}
        </h3>
        {route.tag && (
          <span className="badge badge-secondary badge-sm whitespace-nowrap">
            {route.tag}
          </span>
        )}
      </div>

      <p className="muted flex items-center gap-1.5 text-sm">
        <Clock3 size={14} aria-hidden="true" />
        First departure <span className="tabular-nums">{route.departure}</span>
      </p>

      <p className="text-sm">
        Fare from{" "}
        <span className="font-semibold text-primary tabular-nums">
          {money(route.fareFrom)}
        </span>
      </p>

      <button
        type="button"
        className="btn btn-outline btn-sm mt-2 self-start"
        onClick={() => onSelect?.(route)}
      >
        Search this route
        <ArrowRight size={14} aria-hidden="true" />
      </button>
    </article>
  );
}
