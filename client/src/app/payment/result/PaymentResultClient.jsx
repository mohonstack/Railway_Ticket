"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import { dateLabel, dateTimeLabel, duration, money } from "@/lib/format";

const GENDER_LABEL = { M: "Male", F: "Female", O: "Other" };
const METHOD_LABEL = {
  sslcommerz: "SSLCommerz",
  bkash_test: "bKash Test (simulated)",
  card_test: "Card Test (simulated)",
};

const COPY = {
  failed: {
    icon: "⚠️",
    title: "Payment not completed",
    tone: "text-error",
    body: "The payment could not be confirmed. Your booking is still pending payment and your seats stay held until the hold expires.",
    hint: "You can try paying again before the hold runs out.",
  },
  cancelled: {
    icon: "🚫",
    title: "Payment cancelled",
    tone: "text-error",
    body: "The payment was cancelled at the gateway. Your booking is still pending payment and your seats stay held until the hold expires.",
    hint: "You can try paying again before the hold runs out.",
  },
  pending: {
    icon: "⏳",
    title: "Payment pending confirmation",
    tone: "text-warning",
    body: "We could not verify the payment yet. Nothing is confirmed until the gateway validates it — your booking stays pending in the meantime.",
    hint: "Check your booking again in a moment before trying to pay.",
  },
};

const UNVERIFIED = {
  icon: "🔎",
  title: "Payment not verified",
  tone: "text-error",
  body: "We could not verify a confirmed payment for this link. Open your booking to see its server-confirmed status.",
  hint: "If you just completed payment, allow a moment and try again from your booking.",
};

/**
 * Gateway-return outcome page. `fixedStatus` lets the dedicated
 * `/payment/success`, `/payment/fail` and `/payment/cancel` routes pin their
 * outcome; without it the status comes from `?status=` (`/payment/result`,
 * still used for pending and the mock flow). A `paid` status is never taken
 * on trust — the booking is re-fetched and success renders only once the
 * server reports `BOOKED` + `PAID`.
 */
export default function PaymentResultClient({ fixedStatus = null }) {
  const params = useSearchParams();
  const queryStatus = params.get("status") || "failed";
  const status =
    fixedStatus ??
    (queryStatus === "paid" || Object.hasOwn(COPY, queryStatus)
      ? queryStatus
      : "failed");
  const pnr = params.get("pnr") || "";
  const phone = params.get("phone") || "";

  // A `paid` URL parameter alone is not proof of payment. Fetch the booking
  // and only show the success screen once the server reports it as booked
  // with a PAID payment.
  const bookingPath =
    status === "paid" && pnr
      ? `/bookings/${q(pnr)}${phone ? `?phone=${q(phone)}` : ""}`
      : "";
  const { data, loading, error } = useFetch(bookingPath);
  const booking = data?.booking || null;
  const paidVerified = Boolean(
    booking && booking.status === "BOOKED" && booking.payment?.status === "PAID",
  );
  const verifying = status === "paid" && Boolean(pnr) && loading;

  const ticketHref = pnr
    ? `/ticket?pnr=${q(pnr)}${phone ? `&phone=${q(phone)}` : ""}`
    : "";
  const payHref = pnr
    ? `/pay?pnr=${q(pnr)}${phone ? `&phone=${q(phone)}` : ""}`
    : "";

  if (verifying) {
    return (
      <div className="mx-auto max-w-lg vstack">
        <div className="panel panel-pad text-center">
          <span className="loading loading-spinner loading-lg text-primary" />
          <h1 className="section-title mt-3">Confirming your payment…</h1>
          <p className="muted mt-2 text-sm">
            Checking the server-confirmed status for PNR{" "}
            <span className="font-mono font-semibold">{pnr}</span>.
          </p>
        </div>
      </div>
    );
  }

  if (status === "paid" && paidVerified) {
    const j = booking.journey;
    const method =
      METHOD_LABEL[booking.payment?.method] ||
      booking.payment?.method ||
      "the payment gateway";
    const passengers = booking.passengers || [];

    return (
      <div className="mx-auto max-w-2xl vstack">
        <section className="panel panel-pad">
          <div className="text-center">
            <div
              className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-base-200 text-3xl font-bold text-success"
              aria-hidden="true"
            >
              ✓
            </div>
            <h1 className="mt-3 text-2xl font-bold tracking-tight text-success">
              Payment successful
            </h1>
            <p className="muted mt-2 text-sm">
              Your payment was verified by {method} and your seats are
              confirmed.
            </p>
            <p className="mt-3 text-sm">
              PNR{" "}
              <span className="font-mono text-lg font-bold tracking-wider text-primary">
                {booking.pnr}
              </span>
            </p>
          </div>

          <div className="mt-6 rounded-xl border border-base-300 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="hint">Train</div>
                <div className="font-semibold">
                  {booking.trainName || "Train"}{" "}
                  <span className="muted">#{booking.trainNumber}</span>
                </div>
              </div>
              <StatusBadge status={booking.status} />
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <div>
                <div className="text-lg font-bold">{j?.fromName || "—"}</div>
                <div className="muted text-sm">
                  {j?.fromCode} · departs {j?.departureTime || "—"}
                </div>
              </div>
              <div className="muted text-center text-xs">
                <div>{duration(j?.durationMinutes)}</div>
                <div className="mt-1" aria-hidden="true">
                  →
                </div>
              </div>
              <div className="sm:text-right">
                <div className="text-lg font-bold">{j?.toName || "—"}</div>
                <div className="muted text-sm">
                  {j?.toCode} · arrives {j?.arrivalTime || "—"}
                  {j?.arrivalNextDay ? " (next day)" : ""}
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-base-300 pt-4 text-sm sm:grid-cols-4">
              <div>
                <div className="hint">Date</div>
                <div className="font-medium">{dateLabel(booking.date)}</div>
              </div>
              <div>
                <div className="hint">Class</div>
                <div className="font-medium">{booking.className}</div>
              </div>
              <div>
                <div className="hint">Passengers</div>
                <div className="font-medium">{passengers.length}</div>
              </div>
              <div>
                <div className="hint">Total paid</div>
                <div className="font-bold text-primary">
                  {money(booking.totalFare)}
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-base-300 pt-4">
              <div className="hint mb-2">Passengers &amp; seats</div>
              <div className="grid gap-2">
                {passengers.map((p, index) => (
                  <div
                    key={index}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base-300 px-3 py-2 text-sm"
                  >
                    <span>
                      <span className="font-medium">{p.name}</span>
                      <span className="muted">
                        {" "}
                        · {p.age} yrs · {GENDER_LABEL[p.gender] || p.gender}
                      </span>
                    </span>
                    <span className="badge badge-outline badge-sm font-mono">
                      Seat {p.seat || "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-base-300 bg-base-200/40 p-4">
              <div className="hint mb-2">Payment details</div>
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <div className="hint">Transaction ID</div>
                  <div className="font-mono font-semibold break-all">
                    {booking.payment?.transactionId || "—"}
                  </div>
                </div>
                <div>
                  <div className="hint">Amount paid</div>
                  <div className="font-bold text-primary">
                    {money(booking.totalFare)}{" "}
                    <span className="muted font-normal">BDT</span>
                  </div>
                </div>
                <div>
                  <div className="hint">Order (PNR)</div>
                  <div className="font-mono font-semibold">{booking.pnr}</div>
                </div>
                <div>
                  <div className="hint">Paid at</div>
                  <div className="font-medium">
                    {dateTimeLabel(booking.payment?.paidAt)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {ticketHref && (
              <Link href={ticketHref} className="btn btn-primary">
                View / print e-ticket
              </Link>
            )}
            <Link href="/" className="btn btn-outline">
              Book another trip
            </Link>
          </div>
        </section>
        <p className="hint text-center">
          Payment results are confirmed server-side — this page only displays the
          verified outcome.
        </p>
      </div>
    );
  }

  const info = status === "paid" ? UNVERIFIED : COPY[status];
  const canRetry = !paidVerified;

  return (
    <div className="mx-auto max-w-lg vstack">
      <div className="panel panel-pad text-center">
        <div className="text-4xl" aria-hidden="true">
          {info.icon}
        </div>
        <h1 className={`mt-2 text-2xl font-bold tracking-tight ${info.tone}`}>
          {info.title}
        </h1>
        <p className="muted mt-2 text-sm">{info.body}</p>
        {status === "paid" && error && (
          <p className="mt-2 text-xs text-error" role="alert">
            {error}
          </p>
        )}
        {pnr && (
          <p className="mt-3 text-sm">
            PNR <span className="font-mono font-bold">{pnr}</span>
          </p>
        )}
        <p className="hint mt-4">{info.hint}</p>

        <div className="mt-5 flex flex-wrap justify-center gap-3">
          {canRetry && payHref && (
            <Link href={payHref} className="btn btn-primary">
              {status === "pending" || status === "paid"
                ? "Check booking / pay"
                : "Try payment again"}
            </Link>
          )}
          {canRetry && ticketHref && (
            <Link href={ticketHref} className="btn btn-outline">
              View booking
            </Link>
          )}
          {!pnr && (
            <Link href="/lookup" className="btn btn-primary">
              Look up a booking
            </Link>
          )}
        </div>
      </div>
      <p className="hint text-center">
        Payment results are confirmed server-side — this page only displays the
        verified outcome.
      </p>
    </div>
  );
}
