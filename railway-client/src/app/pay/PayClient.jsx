"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import { dateLabel, duration, money } from "@/lib/format";

const METHODS = [
  {
    value: "bkash_test",
    title: "bKash Test",
    blurb: "Simulated bKash wallet — no real money moves.",
    icon: "📱",
  },
  {
    value: "card_test",
    title: "Card Test",
    blurb: "Simulated card payment — no card details collected.",
    icon: "💳",
  },
];

export default function PayClient() {
  const router = useRouter();
  const params = useSearchParams();
  const pnr = params.get("pnr") || "";
  const phoneParam = params.get("phone") || "";

  const [phone, setPhone] = useState(phoneParam);
  const [phoneInput, setPhoneInput] = useState("");
  const [method, setMethod] = useState("bkash_test");
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState("");

  const bookingPath = pnr
    ? `/bookings/${q(pnr)}${phone ? `?phone=${q(phone)}` : ""}`
    : "";
  const { data, loading, error, status } = useFetch(bookingPath);
  const booking = data?.booking || null;
  const needsPhone = !booking && (status === 403 || status === 400);

  async function pay(event) {
    event.preventDefault();
    if (paying || !booking) return;
    setPaying(true);
    setPayError("");
    try {
      const res = await api(`/bookings/${q(pnr)}/pay`, {
        method: "POST",
        body: { method, shouldSucceed: !simulateFailure },
      });
      const updated = res.booking;
      const paid =
        updated?.payment?.status === "PAID" || updated?.status === "BOOKED";
      if (paid) {
        const phoneUsed = updated.phone || phone || phoneParam;
        router.push(
          `/ticket?pnr=${q(pnr)}${phoneUsed ? `&phone=${q(phoneUsed)}` : ""}`,
        );
        return;
      }
      if (updated?.payment?.status === "FAILED") {
        setPayError(
          "Payment failed (simulated). Your booking is still pending payment and your seats remain held — please try again.",
        );
      } else {
        setPayError("Payment was not confirmed. Please try again.");
      }
      setPaying(false);
    } catch (err) {
      setPayError(err.message);
      setPaying(false);
    }
  }

  function submitPhone(event) {
    event.preventDefault();
    if (phoneInput.trim()) setPhone(phoneInput.trim());
  }

  if (!pnr) {
    return (
      <div className="panel panel-pad text-center">
        <h1 className="section-title">Payment unavailable</h1>
        <p className="muted mt-2 text-sm">Missing booking reference (PNR).</p>
        <Link href="/" className="btn btn-primary mt-4">
          Back to search
        </Link>
      </div>
    );
  }

  if (loading) {
    return <p className="py-10 text-center muted">Loading booking…</p>;
  }

  if (needsPhone) {
    return (
      <div className="mx-auto max-w-md vstack">
        <div className="panel panel-tight vstack">
          <h1 className="section-title">Confirm your booking</h1>
          <p className="muted text-sm">
            Enter the phone number used when booking PNR{" "}
            <span className="font-mono font-semibold">{pnr}</span>.
          </p>
          {error && (
            <div className="alert alert-error py-2 text-sm" role="alert">
              {error}
            </div>
          )}
          <form onSubmit={submitPhone} className="vstack">
            <input
              className="input-box"
              type="tel"
              inputMode="numeric"
              value={phoneInput}
              placeholder="01712345678"
              aria-label="Phone number"
              onChange={(e) => setPhoneInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              Continue
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="panel panel-pad text-center">
        <h1 className="section-title">Booking not found</h1>
        <p className="muted mt-2 text-sm">{error}</p>
        <Link href="/lookup" className="btn btn-primary mt-4">
          Look up a booking
        </Link>
      </div>
    );
  }

  const j = booking.journey;
  const alreadyPaid = booking.status === "BOOKED";

  if (alreadyPaid) {
    return (
      <div className="mx-auto max-w-2xl vstack">
        <div className="panel panel-pad text-center">
          <h1 className="section-title">Payment already completed</h1>
          <p className="muted mt-2 text-sm">
            PNR {booking.pnr} has already been paid for.
          </p>
          <Link
            href={`/ticket?pnr=${q(booking.pnr)}&phone=${q(booking.phone || "")}`}
            className="btn btn-primary mt-4"
          >
            View e-ticket
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="vstack">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Payment</h1>
        <p className="muted text-sm">
          Simulated gateway — no real payment provider is involved.
        </p>
      </header>

      {/* ticket summary */}
      <section className="panel panel-tight">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="muted text-xs">PNR</div>
            <div className="font-mono text-lg font-bold">{booking.pnr}</div>
            <div className="mt-1 text-sm">
              <StatusBadge status={booking.status} />
            </div>
          </div>
          <div className="text-right">
            <div className="font-semibold">{booking.trainName}</div>
            <div className="muted text-sm">
              Train #{booking.trainNumber} · {booking.className}
            </div>
            <div className="muted text-sm">{dateLabel(booking.date)}</div>
          </div>
        </div>

        {j && (
          <div className="muted mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-base-300 pt-3 text-sm">
            <span>
              {j.fromName} {j.departureTime} → {j.toName} {j.arrivalTime}
              {j.arrivalNextDay ? " (+1 day)" : ""}
            </span>
            <span>⏱ {duration(j.durationMinutes)}</span>
            <span>
              {booking.passengers?.length || 0} passenger
              {(booking.passengers?.length || 0) === 1 ? "" : "s"}
            </span>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-base-300 pt-3">
          <span className="muted text-sm">Total payable</span>
          <span className="text-2xl font-bold text-primary">
            {money(booking.totalFare)}
          </span>
        </div>
      </section>

      {payError && (
        <div className="alert alert-error" role="alert">
          <span>{payError}</span>
        </div>
      )}

      <form onSubmit={pay} className="vstack">
        <section className="vstack">
          <h2 className="section-title">Choose a test method</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {METHODS.map((m) => (
              <label
                key={m.value}
                className={`panel cursor-pointer p-4 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/5 ${
                  method === m.value ? "border-primary" : "border-base-300"
                }`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="pay-method"
                    className="radio radio-primary"
                    checked={method === m.value}
                    onChange={() => setMethod(m.value)}
                  />
                  <div>
                    <div className="font-semibold">
                      {m.icon} {m.title}
                    </div>
                    <div className="hint">{m.blurb}</div>
                  </div>
                </div>
              </label>
            ))}
          </div>
        </section>

        <section className="panel panel-tight flex flex-wrap items-center justify-between gap-4">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-warning checkbox-sm"
              checked={simulateFailure}
              onChange={(e) => setSimulateFailure(e.target.checked)}
            />
            <span>
              Simulate failed payment{" "}
              <span className="hint">(sends shouldSucceed: false)</span>
            </span>
          </label>

          <button type="submit" className="btn btn-primary px-6" disabled={paying}>
            {paying ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              `Pay ${money(booking.totalFare)}`
            )}
          </button>
        </section>

        <p className="hint text-center">
          Test mode only — transactions look like TEST-XXXXXX. Nothing is
          charged and no card or wallet details are stored.
        </p>
      </form>
    </div>
  );
}
