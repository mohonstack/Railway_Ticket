"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Clock3, Ruler, TrainFront, TriangleAlert } from "lucide-react";

import Alert from "@/components/ui/Alert";
import EmptyState from "@/components/ui/EmptyState";
import PageHeader from "@/components/ui/PageHeader";
import { SkeletonList } from "@/components/ui/Skeleton";
import { q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import {
  addDays,
  availabilityClass,
  availabilityLabel,
  dateLabel,
  distance,
  duration,
  money,
  shortDayLabel,
  stationLabel,
  time,
} from "@/lib/format";
import { dateWindow, resultsHref, searchHref } from "@/lib/search";

/** Mirrors the server's booking cutoff (railway-server bookings/service.js). */
const CUTOFF_MS = 2 * 60 * 60 * 1000;

/**
 * Live clock, read through `useSyncExternalStore` so render stays pure —
 * `Date.now()` inline would be an impure call during render (React Compiler).
 * The server snapshot is `0` (no cutoff verdict) so hydration never differs.
 */
const subscribeNow = (onStoreChange) => {
  const id = setInterval(onStoreChange, 30_000);
  return () => clearInterval(id);
};
const getNow = () => Date.now();
const getServerNow = () => 0;

function useNow() {
  return useSyncExternalStore(subscribeNow, getNow, getServerNow);
}

export default function SearchClient() {
  const params = useSearchParams();
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const date = params.get("date") || "";
  const pax = Math.max(1, Number(params.get("pax")) || 1);

  const path =
    from && to && date
      ? `/search?from=${q(from)}&to=${q(to)}&date=${q(date)}`
      : "";
  // A failed reload keeps the list already on screen (UI-UX §4.3 error state).
  const { data, loading, error, reload } = useFetch(path, {
    keepPreviousData: true,
  });

  if (!path) {
    return (
      <div className="vstack">
        <PageHeader
          title="Search trains"
          subtitle="Choose a departure station, an arrival station and a travel date to compare trains."
        />
        <div className="panel panel-pad text-center">
          <Link href="/search" className="btn btn-primary">
            Start a search
          </Link>
        </div>
      </div>
    );
  }

  const fromLabel = stationLabel(data?.from?.name, from);
  const toLabel = stationLabel(data?.to?.name, to);
  const results = data?.results ?? [];
  const nextDay = addDays(date, 1);
  const canTryNextDay = Boolean(nextDay) && nextDay <= dateWindow().max;

  return (
    <div className="vstack">
      {/* Journey summary — sticky on desktop, static on mobile (§4.3.1). */}
      <header className="flex flex-wrap items-end justify-between gap-3 lg:sticky lg:top-14 lg:z-20 lg:-mx-6 lg:border-b lg:border-base-300 lg:bg-base-200/95 lg:px-6 lg:py-3 lg:backdrop-blur">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {fromLabel} <span className="text-secondary">→</span> {toLabel}
          </h1>
          <p className="muted mt-1 text-sm sm:text-base">
            {dateLabel(date)} · {pax} passenger{pax === 1 ? "" : "s"}
            {data
              ? ` · ${results.length} train${results.length === 1 ? "" : "s"} found`
              : ""}
          </p>
        </div>
        <Link
          href={searchHref({ from, to, date, pax })}
          className="btn btn-sm btn-outline"
        >
          Edit search
        </Link>
      </header>

      {error && (
        <Alert
          variant="error"
          title="We couldn't fetch results"
          action={
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={reload}
            >
              Retry
            </button>
          }
        >
          {error}
        </Alert>
      )}

      {loading && <SkeletonList />}

      {!loading && data && results.length === 0 && (
        <EmptyState
          icon={TrainFront}
          title={`No trains on this route for ${shortDayLabel(date)}`}
          body={`Nothing runs from ${fromLabel} to ${toLabel} on ${dateLabel(date)}, or every seat is already taken.`}
        >
          {canTryNextDay && (
            <Link
              href={resultsHref({ from, to, date: nextDay, pax })}
              className="btn btn-primary btn-sm"
            >
              Try next day
            </Link>
          )}
          <Link
            href={resultsHref({ from: to, to: from, date, pax })}
            className="btn btn-sm btn-outline"
          >
            Swap direction
          </Link>
          <Link
            href={searchHref({ from, to, date, pax })}
            className="btn btn-sm btn-outline"
          >
            Search again
          </Link>
        </EmptyState>
      )}

      {!loading &&
        data &&
        results.map((train) => (
          <ResultCard
            key={train.tripId || train.trainNumber}
            train={train}
            from={from}
            to={to}
            fromLabel={fromLabel}
            toLabel={toLabel}
            date={date}
            pax={pax}
          />
        ))}
    </div>
  );
}

/** One train: identity, timeline, then the per-class fare/availability table. */
function ResultCard({ train, from, to, fromLabel, toLabel, date, pax }) {
  const now = useNow();
  const halts = Number(train.alightSeq) - Number(train.boardSeq) - 1;
  const departureMs = Date.parse(train.departureAt || "");
  const msUntilDeparture = Number.isFinite(departureMs)
    ? departureMs - now
    : Infinity;
  const departed = msUntilDeparture <= 0;
  const bookingsClosed = msUntilDeparture < CUTOFF_MS;
  const closedReason = departed
    ? "This train has departed — bookings closed"
    : `Departing in ${duration(Math.max(1, Math.round(msUntilDeparture / 60_000)))} — bookings closed`;

  return (
    <article className="panel panel-tight">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{train.name}</h2>
          <p className="muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="font-semibold text-base-content tabular-nums">
              {train.trainNumber}
            </span>
            <span className="badge badge-ghost badge-sm">
              {train.type || "Express"}
            </span>
            {halts > 0 && (
              <span>
                {halts} halt{halts === 1 ? "" : "s"}
              </span>
            )}
          </p>
        </div>
        <div className="text-right">
          <div className="text-xl font-bold text-primary tabular-nums">
            {time(train.departureTime)}{" "}
            <span className="muted font-normal">→</span> {time(train.arrivalTime)}
          </div>
          <div className="muted text-xs">
            {fromLabel} → {toLabel}
            {train.arrivalNextDay && (
              <span className="badge badge-warning badge-sm ml-2 align-middle">
                Next day
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="muted mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <Clock3 size={14} aria-hidden="true" />
          {duration(train.durationMinutes)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Ruler size={14} aria-hidden="true" />
          {distance(train.distanceKm)}
        </span>
        <span>{shortDayLabel(date)}</span>
      </div>

      {bookingsClosed && (
        <p
          className="mt-3 flex items-center gap-1.5 text-sm font-medium text-signal-warn"
          role="status"
        >
          <TriangleAlert size={14} aria-hidden="true" />
          {closedReason}
        </p>
      )}

      <div className="mt-4 table-wrap">
        <table className="table table-sm">
          <thead>
            <tr>
              <th scope="col">Class</th>
              <th scope="col" className="text-right">
                Fare / seat
              </th>
              <th scope="col">Availability</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {train.classes.map((cls) => {
              const soldOut = !(Number(cls.available) > 0);
              const blocked = soldOut || bookingsClosed;
              return (
                <tr key={cls.classCode}>
                  <td className="font-medium">{cls.className}</td>
                  <td className="text-right font-semibold tabular-nums">
                    {money(cls.fare)}
                  </td>
                  <td
                    className={`font-medium ${availabilityClass(cls.available)}`}
                  >
                    {availabilityLabel(cls.available)}
                  </td>
                  <td className="text-right">
                    {blocked ? (
                      <button
                        type="button"
                        className="btn btn-disabled btn-sm"
                        disabled
                      >
                        Book
                      </button>
                    ) : (
                      <Link
                        href={`/book?train=${q(train.trainNumber)}&date=${q(
                          date,
                        )}&class=${q(cls.classCode)}&from=${q(from)}&to=${q(
                          to,
                        )}&pax=${q(String(pax))}`}
                        className="btn btn-primary btn-sm"
                      >
                        Book
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint mt-2">
        Availability updates as you book · fares are per passenger.
      </p>
    </article>
  );
}
