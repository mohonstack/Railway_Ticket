"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import {
  canCancel,
  dateLabel,
  dateTimeLabel,
  duration,
  money,
  refundAmountOf,
  shortDate,
} from "@/lib/format";

const GENDER_LABEL = { M: "Male", F: "Female", O: "Other" };

export default function TicketClient() {
  const router = useRouter();
  const params = useSearchParams();
  const pnr = params.get("pnr") || "";
  const phoneParam = params.get("phone") || "";

  // Local override for the booking returned by a cancellation, so the UI
  // updates without a refetch (and without a setState inside an effect).
  const [override, setOverride] = useState(null);
  const [phoneInput, setPhoneInput] = useState("");

  const [cancelError, setCancelError] = useState("");
  const [cancelResult, setCancelResult] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  const path = pnr
    ? `/bookings/${q(pnr)}${phoneParam ? `?phone=${q(phoneParam)}` : ""}`
    : "";
  const { data, loading, error, status } = useFetch(path);

  const booking = override || data?.booking || null;
  const loadError = pnr ? error : "Missing PNR.";
  const needsPhone =
    !booking && !phoneParam && (status === 403 || status === 400);

  async function submitPhone(event) {
    event.preventDefault();
    const phone = phoneInput.trim();
    if (!phone) return;
    // Keeps the URL shareable/bookmarkable and triggers a refetch.
    router.replace(`/ticket?pnr=${q(pnr)}&phone=${q(phone)}`);
  }

  async function cancelBooking() {
    if (!booking) return;
    const phone = phoneParam || booking.phone || "";
    const confirmed = window.confirm(
      "Cancel this booking? The refund depends on how close you are to departure: 90% more than 48h before, 50% more than 12h before, and 0% after that.",
    );
    if (!confirmed) return;

    setCancelling(true);
    setCancelError("");
    setCancelResult(null);
    try {
      const res = await api(`/bookings/${q(pnr)}/cancel`, {
        method: "POST",
        body: phone ? { phone } : {},
      });
      const refund = refundAmountOf(res);
      setCancelResult({
        refund,
        status: res.booking?.status,
      });
      setOverride(res.booking);
    } catch (err) {
      setCancelError(err.message);
    } finally {
      setCancelling(false);
    }
  }

  if (!pnr) {
    return (
      <div className="panel panel-pad text-center">
        <h1 className="section-title">E-ticket</h1>
        <p className="muted mt-2 text-sm">Missing booking reference (PNR).</p>
        <Link href="/lookup" className="btn btn-primary mt-4">
          Look up a booking
        </Link>
      </div>
    );
  }

  if (loading) {
    return <p className="py-10 text-center muted">Loading ticket…</p>;
  }

  if (needsPhone && !booking) {
    return (
      <div className="mx-auto max-w-md vstack">
        <div className="panel panel-tight vstack">
          <h1 className="section-title">Enter your phone number</h1>
          <p className="muted text-sm">
            To view PNR <span className="font-mono font-semibold">{pnr}</span>,
            enter the phone number given at booking.
          </p>
          {loadError && (
            <div className="alert alert-error py-2 text-sm" role="alert">
              {loadError}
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
              Show ticket
            </button>
          </form>
          <Link href="/lookup" className="hint underline">
          Try another PNR
          </Link>
        </div>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="panel panel-pad text-center">
        <h1 className="section-title">Booking not found</h1>
        <p className="muted mt-2 text-sm">{loadError}</p>
        <Link href="/lookup" className="btn btn-primary mt-4">
          Look up a booking
        </Link>
      </div>
    );
  }

  const j = booking.journey;
  const showCancel = canCancel(booking.status) && !cancelResult;

  return (
    <div className="vstack">
      <div className="row justify-between no-print">
        <h1 className="text-2xl font-bold tracking-tight">E-ticket</h1>
        <div className="row">
          <Link href="/dashboard" className="btn btn-sm btn-outline">
            My bookings
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => window.print()}
          >
            🖨 Print ticket
          </button>
        </div>
      </div>

      {cancelError && (
        <div className="alert alert-error no-print" role="alert">
          <span>Cancellation failed: {cancelError}</span>
        </div>
      )}

      {cancelResult && (
        <div className="alert alert-success no-print" role="status">
          <div>
            <div className="font-semibold">
              Booking {cancelResult.status === "REFUNDED" ? "cancelled — refund issued" : "cancelled"}
            </div>
            <div className="text-sm">
              {cancelResult.refund !== null && cancelResult.refund > 0
                ? `Refund amount: ${money(cancelResult.refund)}`
                : "No refund is due for this cancellation (within 12 hours of departure)."}
            </div>
          </div>
        </div>
      )}

      <article className="panel print-flat">
        {/* header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-base-300 p-5">
          <div>
            <div className="hint">Booking reference (PNR)</div>
            <div className="font-mono text-2xl font-bold tracking-tight text-primary">
              {booking.pnr}
            </div>
            <div className="mt-2">
              <StatusBadge status={booking.status} size="md" />
            </div>
          </div>
          <div className="text-right">
            <div className="hint">Passenger contact</div>
            <div className="font-medium">{booking.phone}</div>
            {booking.email && (
              <div className="muted text-sm">{booking.email}</div>
            )}
            <div className="muted mt-1 text-xs">
              Booked {dateTimeLabel(booking.createdAt)}
            </div>
          </div>
        </div>

        {/* journey */}
        <div className="border-b border-base-300 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xl font-bold">{j?.fromName || "—"}</div>
              <div className="muted text-sm">{j?.fromCode}</div>
              <div className="text-lg font-semibold text-primary">
                {j?.departureTime}
              </div>
              <div className="muted text-xs">{shortDate(booking.date)}</div>
            </div>

            <div className="muted text-center text-xs">
              <div>⏱ {duration(j?.durationMinutes ?? 0)}</div>
              <div>📏 {j?.distanceKm ?? "—"} km</div>
              <div className="mt-1 rounded-full bg-base-200 px-2 py-1">
                {booking.trainName}
              </div>
              <div className="hint">#{booking.trainNumber}</div>
            </div>

            <div className="text-right">
              <div className="text-xl font-bold">{j?.toName || "—"}</div>
              <div className="muted text-sm">{j?.toCode}</div>
              <div className="text-lg font-semibold text-primary">
                {j?.arrivalTime}
                {j?.arrivalNextDay && (
                  <span className="badge badge-warning badge-sm ml-2 align-middle">
                    Next day
                  </span>
                )}
              </div>
              <div className="muted text-xs">
                {shortDate(
                  j?.arrivalNextDay
                    ? nextDay(booking.date)
                    : booking.date,
                )}
              </div>
            </div>
          </div>

          <div className="muted mt-4 flex flex-wrap gap-x-5 gap-y-1 border-t border-base-300 pt-3 text-sm">
            <span className="font-semibold text-base-content">
              {dateLabel(booking.date)}
            </span>
            <span>Class: {booking.className}</span>
            {booking.cancelDeadline && (
              <span>Cancel by {dateTimeLabel(booking.cancelDeadline)}</span>
            )}
          </div>
        </div>

        {/* passengers */}
        <div className="border-b border-base-300 p-5">
          <h2 className="mb-3 section-title">Passengers</h2>
          <div className="table-wrap">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  <th>Age</th>
                  <th>Gender</th>
                  <th>Seat</th>
                </tr>
              </thead>
              <tbody>
                {booking.passengers?.map((p, index) => (
                  <tr key={`${p.name}-${index}`}>
                    <td>{index + 1}</td>
                    <td className="font-medium">{p.name}</td>
                    <td>{p.age}</td>
                    <td>{GENDER_LABEL[p.gender] || p.gender}</td>
                    <td className="font-mono font-semibold">{p.seat || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* fare + payment */}
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 section-title">Fare summary</h2>
            <dl className="text-sm">
              <div className="flex justify-between py-1">
                <dt className="muted">Total fare</dt>
                <dd className="font-semibold">{money(booking.totalFare)}</dd>
              </div>
              <div className="flex justify-between py-1">
                <dt className="muted">Refund amount</dt>
                <dd className="font-semibold text-signal-ok">
                  {booking.refundAmount
                    ? money(booking.refundAmount)
                    : booking.status === "CANCELLED" ||
                        booking.status === "REFUNDED"
                      ? money(0)
                      : "—"}
                </dd>
              </div>
              {booking.cancelledAt && (
                <div className="flex justify-between py-1">
                  <dt className="muted">Cancelled at</dt>
                  <dd>{dateTimeLabel(booking.cancelledAt)}</dd>
                </div>
              )}
            </dl>
          </div>

          <div>
            <h2 className="mb-2 section-title">Payment</h2>
            <dl className="text-sm">
              <div className="flex justify-between py-1">
                <dt className="muted">Status</dt>
                <dd>
                  <StatusBadge status={booking.payment?.status || "PENDING"} />
                </dd>
              </div>
              <div className="flex justify-between py-1">
                <dt className="muted">Method</dt>
                <dd>{booking.payment?.method || "—"}</dd>
              </div>
              <div className="flex justify-between py-1">
                <dt className="muted">Transaction</dt>
                <dd className="font-mono">
                  {booking.payment?.transactionId || "—"}
                </dd>
              </div>
              <div className="flex justify-between py-1">
                <dt className="muted">Paid at</dt>
                <dd>{dateTimeLabel(booking.payment?.paidAt)}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div className="border-t border-base-300 p-5">
          <p className="hint">
            This is a simulated ticket generated by a portfolio demo. It is not
            valid for travel on Bangladesh Railway.
          </p>
        </div>
      </article>

      {showCancel && (
        <div className="panel panel-tight flex flex-wrap items-center justify-between gap-4 no-print">
          <div>
            <div className="font-semibold">Changed your mind?</div>
            <p className="hint">
              {booking.status === "PENDING_PAYMENT"
                ? "This booking is awaiting payment — cancelling releases the held seats."
                : "Refunds: 90% if you cancel more than 48h before departure, 50% more than 12h before, 0% after that."}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-error btn-outline"
            onClick={cancelBooking}
            disabled={cancelling}
          >
            {cancelling ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              "Cancel booking"
            )}
          </button>
        </div>
      )}
    </div>
  );
}

function nextDay(dateString) {
  const d = new Date(`${dateString}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}
