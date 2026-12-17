"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/shadcn/status-badge";
import Alert from "@/components/shadcn/banner";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadcn/dialog";
import { dateTimeLabel, money, shortDate } from "@/lib/format";

const PAYMENT_BADGE = {
  PAID: "border-transparent bg-emerald-600 text-white",
  PENDING: "border-transparent bg-amber-500 text-white",
  FAILED: "border-transparent bg-rose-600 text-white",
};

/** "135" minutes → "2h 15m". */
function durationLabel(minutes) {
  if (typeof minutes !== "number") return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Admin booking detail dialog — reads `GET /bookings/:pnr` with the admin
 * token (no phone needed: `assertBookingOwnership` passes admins).
 * Shared by the Bookings tab and the Dashboard's recent-bookings rows.
 * Pass `pnr` to open; `onClose` fires on Escape / overlay / Close.
 */
export default function BookingDetailsDialog({ pnr, onClose }) {
  const open = Boolean(pnr);
  const { data, loading, error } = useFetch(open ? `/bookings/${q(pnr)}` : null);
  const detail = data?.booking ?? null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{pnr}</span>
            {detail && <StatusBadge status={detail.status} />}
          </DialogTitle>
          <DialogDescription>
            Full booking record, including payment status.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="vstack gap-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {error && (
          <Alert variant="error">
            <CircleAlert aria-hidden="true" />
            {error}
          </Alert>
        )}

        {detail && !loading && (
          <div className="vstack gap-4 text-sm">
            {/* journey */}
            <div className="rounded-lg border p-3">
              <div className="font-medium">
                {detail.trainName}{" "}
                <span className="text-muted-foreground font-normal">
                  #{detail.trainNumber}
                </span>
              </div>
              <div className="text-muted-foreground">
                {shortDate(detail.date)} · {detail.className}
              </div>
              <div className="mt-2 flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold">{detail.journey.fromCode}</div>
                  <div className="font-mono">{detail.journey.departureTime}</div>
                  <div className="text-muted-foreground text-xs">
                    {detail.journey.fromName}
                  </div>
                </div>
                <div className="text-muted-foreground pt-1 text-xs">
                  {durationLabel(detail.journey.durationMinutes)} ·{" "}
                  {detail.journey.distanceKm} km
                </div>
                <div className="text-right">
                  <div className="font-semibold">{detail.journey.toCode}</div>
                  <div className="font-mono">
                    {detail.journey.arrivalTime}
                    {detail.journey.arrivalNextDay && (
                      <span className="text-amber-600"> +1</span>
                    )}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {detail.journey.toName}
                  </div>
                </div>
              </div>
            </div>

            {/* passengers */}
            <div>
              <div className="mb-1 font-medium">Passengers</div>
              <ul className="vstack gap-1">
                {detail.passengers.map((p, i) => (
                  <li
                    key={`${p.name}-${i}`}
                    className="flex items-center justify-between rounded border px-2 py-1.5"
                  >
                    <span>
                      {p.name}{" "}
                      <span className="text-muted-foreground">
                        ({p.age} · {p.gender})
                      </span>
                    </span>
                    <span className="font-mono text-xs">{p.seat ?? "—"}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* payment + fare */}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border p-3">
                <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Payment
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <Badge
                    className={`px-1.5 py-0.5 text-[11px] ${
                      PAYMENT_BADGE[detail.payment.status] ||
                      "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {detail.payment.status}
                  </Badge>
                  <span>{detail.payment.method ?? "—"}</span>
                </div>
                {detail.payment.transactionId && (
                  <div className="text-muted-foreground mt-1 font-mono text-xs">
                    {detail.payment.transactionId}
                  </div>
                )}
                {detail.payment.paidAt && (
                  <div className="text-muted-foreground mt-0.5 text-xs">
                    Paid {dateTimeLabel(detail.payment.paidAt)}
                  </div>
                )}
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Fare
                </div>
                <div className="mt-1 text-lg font-semibold">
                  {money(detail.totalFare)}
                </div>
                <div className="text-muted-foreground text-xs">
                  {money(detail.farePerPassenger)} × {detail.passengers.length}{" "}
                  passenger{detail.passengers.length === 1 ? "" : "s"}
                </div>
                {(detail.status === "REFUNDED" ||
                  detail.status === "CANCELLED") && (
                  <div className="mt-1 text-xs">
                    <span className="text-emerald-600">
                      Refund {money(detail.refundAmount ?? 0)} (
                      {detail.refundPercent ?? 0}%)
                    </span>
                    {detail.cancelledAt && (
                      <div className="text-muted-foreground">
                        Cancelled {dateTimeLabel(detail.cancelledAt)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* meta */}
            <div className="text-muted-foreground grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <span>Phone</span>
              <span className="text-foreground font-mono">{detail.phone}</span>
              {detail.email && (
                <>
                  <span>Email</span>
                  <span className="text-foreground">{detail.email}</span>
                </>
              )}
              <span>Booked</span>
              <span className="text-foreground">
                {dateTimeLabel(detail.createdAt)}
              </span>
              <span>Refund deadline</span>
              <span className="text-foreground">
                {dateTimeLabel(detail.cancelDeadline)}
              </span>
              {detail.status === "PENDING_PAYMENT" && detail.expiresAt && (
                <>
                  <span>Seat hold expires</span>
                  <span className="text-foreground">
                    {dateTimeLabel(detail.expiresAt)}
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button asChild variant="outline" size="sm">
            <Link href={`/ticket?pnr=${q(pnr ?? "")}`}>Open e-ticket</Link>
          </Button>
          <Button size="sm" onClick={() => onClose?.()}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
