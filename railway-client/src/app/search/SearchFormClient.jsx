"use client";

import { useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import Chip from "@/components/ui/Chip";
import SearchWidget from "@/components/search/SearchWidget";
import { useRecentSearches } from "@/lib/hooks";
import { shortDayLabel } from "@/lib/format";
import { dhakaDayString, quickPicks, resultsHref } from "@/lib/search";

/**
 * The form half of /search (UI-UX §4.2): the homepage widget in full-page
 * treatment, plus quick date picks and recent searches. Submitting replaces
 * history so Back from the results doesn't replay an identical form entry.
 */
export default function SearchFormClient() {
  const params = useSearchParams();
  const router = useRouter();
  const uid = useId();
  const recent = useRecentSearches();

  const [values, setValues] = useState(() => ({
    from: params.get("from") || "",
    to: params.get("to") || "",
    date: params.get("date") || dhakaDayString(0),
    pax: Number(params.get("pax")) || 1,
  }));

  const picks = quickPicks();

  return (
    <SearchWidget values={values} onChange={setValues} replace>
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-labelledby={`${uid}-quick`}
      >
        <span id={`${uid}-quick`} className="text-sm font-medium">
          Quick picks
        </span>
        {picks.map((pick) => (
          <Chip
            key={pick.label}
            selected={values.date === pick.value}
            onClick={() => setValues((prev) => ({ ...prev, date: pick.value }))}
          >
            {pick.label}
          </Chip>
        ))}
      </div>

      {recent.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-labelledby={`${uid}-recent`}
        >
          <span id={`${uid}-recent`} className="text-sm font-medium">
            Recent searches
          </span>
          {recent.map((entry, index) => (
            <Chip
              key={`${entry.from}-${entry.to}-${entry.date}-${index}`}
              onClick={() => router.push(resultsHref(entry))}
            >
              {entry.from} → {entry.to} · {shortDayLabel(entry.date)}
            </Chip>
          ))}
        </div>
      )}
    </SearchWidget>
  );
}
