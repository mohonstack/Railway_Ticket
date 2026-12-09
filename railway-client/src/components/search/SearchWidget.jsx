"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Search } from "lucide-react";

import Alert from "@/components/ui/Alert";
import { useStations } from "@/lib/hooks";
import { addRecentSearch } from "@/lib/recentSearches";
import { dateWindow, dayLabel, resultsHref, validateSearch } from "@/lib/search";
import DateField from "./DateField";
import PassengerCounter from "./PassengerCounter";
import StationCombobox from "./StationCombobox";

/**
 * The one search form, used by the homepage hero and the dedicated /search
 * page — identical field set, per UI-UX §6.5 `SearchWidget`.
 *
 * Controlled: the parent owns `{from, to, date, pax}` so route cards and
 * quick-pick chips can prefill it. Validation runs on submit *and* on blur,
 * messages are specific and corrective (§9), the first invalid control gets
 * focus on a failed submit, and the server stays authoritative (its 400 wins
 * later).
 */
export default function SearchWidget({ values, onChange, replace = false, children }) {
  const router = useRouter();
  const uid = useId();
  const formRef = useRef(null);
  const { stations, loading, error: stationsError, reload } = useStations();

  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [swaps, setSwaps] = useState(0);

  const { errors } = validateSearch(values);
  const { min, max } = dateWindow();
  const messageFor = (field) =>
    submitted || touched[field] ? errors[field] || "" : "";

  const set = (field) => (value) => onChange?.({ ...values, [field]: value });
  const touch = (field) => () => setTouched((prev) => ({ ...prev, [field]: true }));

  function swap() {
    onChange?.({ ...values, from: values.to, to: values.from });
    setSwaps((n) => n + 1);
  }

  function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);
    if (!validateSearch(values).ok) {
      // First-error focus (UI-UX §9.4) — deferred so the messages exist first.
      requestAnimationFrame(() => {
        formRef.current
          ?.querySelector('[aria-invalid="true"], [data-invalid="true"]')
          ?.focus();
      });
      return;
    }
    addRecentSearch(values);
    router[replace ? "replace" : "push"](resultsHref(values));
  }

  const fromId = `${uid}-from`;
  const toId = `${uid}-to`;
  const dateId = `${uid}-date`;
  const paxId = `${uid}-pax`;
  const loadingId = `${uid}-loading`;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      className="panel panel-tight space-y-4 border-primary/20 bg-white text-base-content shadow-xl shadow-emerald-950/10"
      aria-busy={loading}
    >
      {stationsError && (
        <Alert
          variant="error"
          title="Could not load stations"
          action={
            <button type="button" className="btn btn-sm btn-outline" onClick={reload}>
              Retry
            </button>
          }
        >
          {stationsError}
        </Alert>
      )}

      {/* One row at ≥768 (UI-UX §4.1), stacked below — the six controls do
          not fit side by side between 640 and 767 px. */}
      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_1fr_1fr_auto] md:items-start">
        <StationCombobox
          id={fromId}
          label="From"
          value={values.from}
          stations={stations}
          loading={loading}
          error={stationsError && stations.length === 0 ? "Stations unavailable" : messageFor("from")}
          onChange={set("from")}
          onBlur={touch("from")}
        />

        <div className="flex items-center justify-start pb-1 md:mt-6 md:justify-center md:pb-0">
          <button
            type="button"
            onClick={swap}
            className="btn btn-circle btn-sm border-primary/30 bg-emerald-50 text-primary hover:border-primary hover:bg-primary hover:text-white"
            aria-label="Swap departure and arrival stations"
            title="Swap stations"
          >
            <ArrowLeftRight
              size={16}
              aria-hidden="true"
              style={{
                transform: `rotate(${swaps * 180}deg)`,
                transition: "transform 200ms ease-out",
              }}
            />
          </button>
        </div>

        <StationCombobox
          id={toId}
          label="To"
          value={values.to}
          stations={stations}
          loading={loading}
          error={messageFor("to")}
          onChange={set("to")}
          onBlur={touch("to")}
        />

        <DateField
          id={dateId}
          label="Date"
          value={values.date}
          min={min}
          max={max}
          hint={`Today – ${dayLabel(max)}`}
          error={messageFor("date")}
          onChange={set("date")}
          onBlur={touch("date")}
        />

        <PassengerCounter
          id={paxId}
          value={values.pax}
          onChange={set("pax")}
          onBlur={touch("pax")}
          error={messageFor("pax")}
        />

        <div className="w-full md:mt-6 md:w-auto">
          <button
            type="submit"
            className="btn btn-primary w-full border-0 bg-gradient-to-r from-primary to-accent text-white shadow-md shadow-primary/25 hover:brightness-105 md:w-auto"
            disabled={loading}
            aria-describedby={loading ? loadingId : undefined}
          >
            <Search size={16} aria-hidden="true" />
            Search trains
          </button>
          {loading && (
            <p id={loadingId} className="hint mt-1">
              Loading stations…
            </p>
          )}
        </div>
      </div>

      {children}

      <p className="hint">
        Booking window: today up to 30 days ahead · up to 4 passengers ·
        seats are assigned automatically at booking time. Simulated data — no
        real bookings on Bangladesh Railway.
      </p>
    </form>
  );
}
