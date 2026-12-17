"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, errorStatus, q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { classDisplayName, dateLabel, money } from "@/lib/format";

const GENDERS = [
  { value: "M", label: "Male" },
  { value: "F", label: "Female" },
  { value: "O", label: "Other" },
];

const MAX_PASSENGERS = 4;

function emptyPassenger() {
  return { name: "", age: "", gender: "M" };
}

export default function BookClient() {
  const router = useRouter();
  const params = useSearchParams();
  const train = params.get("train") || "";
  const date = params.get("date") || "";
  const classCode = params.get("class") || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";

  // Passenger count travels with the search (results → book) and is clamped
  // to the server's 1–4 rule; the user can still adjust it before paying.
  const initialPax = Math.min(
    MAX_PASSENGERS,
    Math.max(1, Number(params.get("pax")) || 1),
  );
  const [passengers, setPassengers] = useState(() =>
    Array.from({ length: initialPax }, emptyPassenger),
  );
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [soldOut, setSoldOut] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const missingParams = !train || !date || !classCode || !from || !to;

  // Fare, class name and the availability snapshot all come from the
  // authoritative search endpoint — one request, no separate lookup needed.
  const searchPath = missingParams
    ? ""
    : `/search?from=${q(from)}&to=${q(to)}&date=${q(date)}`;

  const {
    data: searchRes,
    loading: searchLoading,
    error: searchError,
  } = useFetch(searchPath);

  // Everything below is render-time derivation — no effects, no setState.
  let summary = null;
  let loadError = "";
  let loading = searchLoading;

  if (missingParams) {
    loading = false;
    loadError = "This booking link is missing required details. Please search again.";
  } else if (searchLoading) {
    // still fetching the journey summary
  } else if (!searchRes) {
    loading = false;
    loadError = searchError || "Could not load this journey. Please search again.";
  } else {
    const result = searchRes.results.find((r) => r.trainNumber === train);
    const cls = result?.classes.find((c) => c.classCode === classCode);
    if (!result || !cls) {
      loadError =
        "That train does not run on the selected date, or it has no such class for this route. Please pick another option.";
    } else {
      summary = {
        trainName: result.name,
        trainNumber: result.trainNumber,
        className: cls.className,
        fare: cls.fare,
        departureTime: result.departureTime,
        arrivalTime: result.arrivalTime,
        arrivalNextDay: result.arrivalNextDay,
        fromName: searchRes.from?.name || from,
        toName: searchRes.to?.name || to,
        available: cls.available,
        totalSeats: cls.totalSeats,
      };
    }
  }

  const total = summary ? summary.fare * passengers.length : 0;

  function updatePassenger(index, patch) {
    setPassengers((prev) =>
      prev.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    );
  }

  function addPassenger() {
    if (passengers.length < MAX_PASSENGERS) {
      setPassengers((prev) => [...prev, emptyPassenger()]);
    }
  }

  function removePassenger(index) {
    if (passengers.length > 1) {
      setPassengers((prev) => prev.filter((_, i) => i !== index));
    }
  }

  const backHref = `/results?from=${q(from)}&to=${q(to)}&date=${q(date)}`;

  function validate() {
    for (let i = 0; i < passengers.length; i += 1) {
      const p = passengers[i];
      const label = `Passenger ${i + 1}`;
      if (!p.name.trim()) return `${label}: name is required.`;
      const age = Number(p.age);
      if (!p.age || !Number.isInteger(age) || age < 1 || age > 120) {
        return `${label}: enter an age between 1 and 120.`;
      }
      if (!["M", "F", "O"].includes(p.gender)) {
        return `${label}: please choose a gender.`;
      }
    }
    if (!/^\d{10,15}$/.test(phone.trim())) {
      return "Enter a valid phone number (digits only, e.g. 01712345678). It is required to look up or cancel the ticket.";
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return "Enter a valid email address, or leave it empty.";
    }
    return "";
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSoldOut(false);
    setSubmitting(true);

    const body = {
      trainNumber: train,
      date,
      classCode,
      from,
      to,
      passengers: passengers.map((p) => ({
        name: p.name.trim(),
        age: Number(p.age),
        gender: p.gender,
      })),
      phone: phone.trim(),
    };
    const trimmedEmail = email.trim();
    if (trimmedEmail) body.email = trimmedEmail;

    try {
      const res = await api("/bookings", { method: "POST", body });
      const pnr = res?.booking?.pnr;
      if (!pnr) throw new Error("The server did not return a PNR.");
      router.push(`/pay?pnr=${q(pnr)}&phone=${q(phone.trim())}`);
    } catch (err) {
      if (errorStatus(err) === 409) {
        setSoldOut(true);
        setError(err.message);
      } else {
        setError(err.message);
      }
      setSubmitting(false);
    }
  }

  if (missingParams) {
    return (
      <div className="panel panel-pad text-center">
        <h1 className="section-title">Booking unavailable</h1>
        <p className="muted mt-2 text-sm">{loadError}</p>
        <Link href="/" className="btn btn-primary mt-4">
          Back to search
        </Link>
      </div>
    );
  }

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Passenger details</h1>
          <p className="muted text-sm">
            Maximum {MAX_PASSENGERS} passengers per booking · seats are assigned
            automatically
          </p>
        </div>
        <Link href={backHref} className="btn btn-sm btn-outline">
          ← Back to results
        </Link>
      </header>

      {loadError && (
        <div className="alert alert-error" role="alert">
          <div>
            <div className="font-semibold">Could not load this journey</div>
            <div className="text-sm">{loadError}</div>
            <Link href={backHref} className="btn btn-sm btn-outline mt-2">
              Back to results
            </Link>
          </div>
        </div>
      )}

      {/* journey summary */}
      <section className="panel panel-tight">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">
              {summary
                ? summary.trainName
                : loadError
                  ? "Journey unavailable"
                  : "Loading train…"}
            </h2>
            <p className="muted text-sm">
              Train #{train} · {classDisplayName(classCode)}
              {summary ? ` · ${summary.fromName} → ${summary.toName}` : ""}
            </p>
            <p className="muted text-sm">
              {dateLabel(date)}
              {summary && ` · departs ${summary.departureTime}, arrives ${summary.arrivalTime}`}
              {summary?.arrivalNextDay && " (next day)"}
            </p>
          </div>
          <div className="text-right">
            <div className="text-sm muted">Fare per seat</div>
            <div className="text-xl font-bold text-primary">
              {summary ? money(summary.fare) : "…"}
            </div>
            {summary && (
              <div className="hint">
                {summary.available > 0
                  ? `${summary.available} of ${summary.totalSeats} seats left`
                  : "No seats left in this class"}
              </div>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div className="alert alert-error" role="alert">
          <div>
            <div className="font-semibold">
              {soldOut ? "Seats sold out" : "Booking failed"}
            </div>
            <div className="text-sm">{error}</div>
            {soldOut && (
              <Link href={backHref} className="btn btn-sm btn-outline mt-2">
                Pick another train
              </Link>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="vstack">
        <section className="panel panel-tight vstack">
          <div className="flex items-center justify-between">
            <h2 className="section-title">Passengers</h2>
            <span className="badge badge-ghost badge-sm">
              {passengers.length} / {MAX_PASSENGERS}
            </span>
          </div>

          <div className="vstack">
            {passengers.map((passenger, index) => (
              <fieldset
                key={index}
                className="rounded-xl border border-base-300 p-3 sm:p-4"
              >
                <legend className="px-1 text-sm font-semibold text-primary">
                  Passenger {index + 1}
                </legend>
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                  <div>
                    <label className="field-label" htmlFor={`p-name-${index}`}>
                      Full name
                    </label>
                    <input
                      id={`p-name-${index}`}
                      className="input-box"
                      value={passenger.name}
                      placeholder="As printed on NID"
                      onChange={(e) => updatePassenger(index, { name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`p-age-${index}`}>
                      Age
                    </label>
                    <input
                      id={`p-age-${index}`}
                      className="input-box"
                      type="number"
                      min="1"
                      max="120"
                      value={passenger.age}
                      placeholder="28"
                      onChange={(e) => updatePassenger(index, { age: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor={`p-gender-${index}`}>
                      Gender
                    </label>
                    <select
                      id={`p-gender-${index}`}
                      className="select-box"
                      value={passenger.gender}
                      onChange={(e) =>
                        updatePassenger(index, { gender: e.target.value })
                      }
                    >
                      {GENDERS.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {passengers.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs mt-2 text-error"
                    onClick={() => removePassenger(index)}
                  >
                    Remove passenger {index + 1}
                  </button>
                )}
              </fieldset>
            ))}
          </div>

          <div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={addPassenger}
              disabled={passengers.length >= MAX_PASSENGERS}
            >
              + Add passenger
            </button>
          </div>
        </section>

        <section className="panel panel-tight vstack">
          <h2 className="section-title">Contact</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="phone">
                Phone (required)
              </label>
              <input
                id="phone"
                className="input-box"
                type="tel"
                inputMode="numeric"
                value={phone}
                placeholder="01712345678"
                onChange={(e) => setPhone(e.target.value)}
              />
              <p className="hint mt-1">
                Needed to look up or cancel the ticket with your PNR.
              </p>
            </div>
            <div>
              <label className="field-label" htmlFor="email">
                Email (optional)
              </label>
              <input
                id="email"
                className="input-box"
                type="email"
                value={email}
                placeholder="you@example.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>
        </section>

        <section className="panel panel-tight flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="muted text-sm">
              {passengers.length} × {summary ? money(summary.fare) : "fare"}{" "}
              (incl. all charges)
            </div>
            <div className="text-2xl font-bold text-primary">{money(total)}</div>
          </div>
          <button
            type="submit"
            className="btn btn-primary px-8"
            disabled={submitting || loading || !summary}
          >
            {submitting ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              "Continue to payment"
            )}
          </button>
        </section>
      </form>
    </div>
  );
}
