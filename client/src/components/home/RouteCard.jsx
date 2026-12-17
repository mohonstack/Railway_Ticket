"use client";

import { ArrowRight, Clock3, TrainFront } from "lucide-react";

import { money } from "@/lib/format";

const ROUTE_THEMES = [
  {
    bar: "from-emerald-600 via-primary to-teal-500",
    surface: "hover:border-emerald-300",
    codeBg: "bg-emerald-50 text-primary border-emerald-200",
    badge: "bg-rose-500 text-white",
    priceBg: "bg-emerald-50 text-primary",
    cta: "bg-primary/10 text-primary hover:bg-primary hover:text-white",
  },
  {
    bar: "from-sky-500 via-cyan-600 to-teal-500",
    surface: "hover:border-sky-300",
    codeBg: "bg-sky-50 text-sky-800 border-sky-200",
    badge: "bg-sky-600 text-white",
    priceBg: "bg-sky-50 text-sky-800",
    cta: "bg-sky-50 text-sky-800 hover:bg-sky-600 hover:text-white",
  },
  {
    bar: "from-amber-500 via-orange-500 to-rose-500",
    surface: "hover:border-amber-300",
    codeBg: "bg-amber-50 text-amber-900 border-amber-200",
    badge: "bg-amber-600 text-white",
    priceBg: "bg-amber-50 text-amber-900",
    cta: "bg-amber-50 text-amber-900 hover:bg-amber-600 hover:text-white",
  },
  {
    bar: "from-rose-500 via-secondary to-pink-600",
    surface: "hover:border-rose-300",
    codeBg: "bg-rose-50 text-rose-800 border-rose-200",
    badge: "bg-teal-600 text-white",
    priceBg: "bg-rose-50 text-rose-800",
    cta: "bg-rose-50 text-rose-800 hover:bg-secondary hover:text-white",
  },
];

/**
 * Popular-route card (UI-UX §4.1 §3). Selecting it prefills the search
 * widget instead of navigating — the user still confirms date and passengers.
 * Times/fares are indicative; the results page shows server-computed values.
 */
export default function RouteCard({ route, index = 0, onSelect }) {
  const theme = ROUTE_THEMES[index % ROUTE_THEMES.length];

  return (
    <article
      className={`panel group relative flex flex-col gap-3 overflow-hidden p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${theme.surface}`}
    >
      <div
        className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${theme.bar}`}
        aria-hidden="true"
      />

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${theme.codeBg}`}
        >
          <TrainFront size={12} aria-hidden="true" />
          {route.from} → {route.to}
        </span>
        {route.tag && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap shadow-2xs ${theme.badge}`}
          >
            {route.tag}
          </span>
        )}
      </div>

      <div>
        <h3 className="text-base font-bold leading-6 text-base-content">
          {route.fromName}{" "}
          <span className="text-secondary" aria-hidden="true">
            →
          </span>{" "}
          <span className="sr-only">to </span>
          {route.toName}
        </h3>
        <p className="muted mt-1 flex items-center gap-1.5 text-xs">
          <Clock3 size={13} aria-hidden="true" />
          First departure{" "}
          <span className="font-medium text-base-content tabular-nums">
            {route.departure}
          </span>
        </p>
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-base-300/70 pt-3">
        <div>
          <span className="hint block">Fare from</span>
          <span
            className={`mt-0.5 inline-block rounded-md px-2 py-0.5 text-sm font-bold tabular-nums ${theme.priceBg}`}
          >
            {money(route.fareFrom)}
          </span>
        </div>

        <button
          type="button"
          className={`btn btn-sm border-0 font-semibold transition-colors ${theme.cta}`}
          onClick={() => onSelect?.(route)}
        >
          Search
          <ArrowRight
            size={14}
            className="transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>
      </div>
    </article>
  );
}
