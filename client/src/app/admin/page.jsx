"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Ban,
  Banknote,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Hourglass,
  Plus,
  Ticket,
  TrainFront,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/shadcn/status-badge";
import Alert from "@/components/shadcn/banner";
import Table from "@/components/shadcn/data-table";
import BookingDetailsDialog from "@/components/shadcn/booking-details-dialog";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import { dateTimeLabel, money, shortDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const RANGES = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];
const RANGE_LABELS = Object.fromEntries(RANGES.map((r) => [r.value, r.label]));

const BY_STATUS = [
  { key: "BOOKED", label: "Booked", bar: "bg-emerald-600" },
  { key: "PENDING_PAYMENT", label: "Pending", bar: "bg-amber-500" },
  { key: "CANCELLED", label: "Cancelled", bar: "bg-slate-500" },
  { key: "REFUNDED", label: "Refunded", bar: "bg-sky-600" },
  { key: "EXPIRED", label: "Expired", bar: "bg-slate-300" },
];

const numberLabel = (value) => Number(value).toLocaleString("en-US");

/** Δ-vs-previous-period chip. Renders nothing for non-comparable metrics. */
function Delta({ metric }) {
  if (
    !metric ||
    typeof metric.value !== "number" ||
    typeof metric.previous !== "number" ||
    typeof metric.delta !== "number"
  ) {
    return null;
  }
  const { value, previous, delta } = metric;
  let label;
  if (previous === 0 && value === 0) {
    label = "No change vs previous period";
  } else if (previous === 0) {
    label = `+${numberLabel(value)} vs previous period`;
  } else {
    const pct = Math.round((delta / previous) * 100);
    label = `${pct > 0 ? "+" : ""}${pct}% vs previous period`;
  }
  return (
    <span
      className={cn(
        "flex items-center gap-1 text-xs",
        delta > 0 && "text-emerald-600",
        delta < 0 && "text-rose-600",
        delta === 0 && "text-muted-foreground",
      )}
    >
      {delta > 0 && <TrendingUp size={13} aria-hidden="true" />}
      {delta < 0 && <TrendingDown size={13} aria-hidden="true" />}
      {label}
    </span>
  );
}

/**
 * Stat tiles from the `/admin/stats` payload. A tile only appears when its
 * metric is a number — a missing field hides the tile instead of rendering
 * NaN/undefined (UI-UX §5.1 graceful degradation).
 */
function buildTiles(stats) {
  if (!stats) return [];
  const period = stats.period ?? {};
  const snapshot = stats.snapshot ?? {};
  const tiles = [];

  if (typeof period.bookings?.value === "number") {
    tiles.push({
      key: "bookings",
      label: "Bookings",
      icon: Ticket,
      value: numberLabel(period.bookings.value),
      metric: period.bookings,
    });
  }
  if (typeof period.revenue?.value === "number") {
    tiles.push({
      key: "revenue",
      label: "Revenue (৳)",
      icon: Banknote,
      value: money(period.revenue.value),
      metric: period.revenue,
    });
  }
  if (typeof period.pendingPayments?.value === "number") {
    tiles.push({
      key: "pendingPayments",
      label: "Pending payments",
      icon: Hourglass,
      value: numberLabel(period.pendingPayments.value),
      metric: period.pendingPayments,
    });
  }
  if (typeof period.cancelledRefunded?.value === "number") {
    tiles.push({
      key: "cancelledRefunded",
      label: "Cancelled / refunded",
      icon: Ban,
      value: numberLabel(period.cancelledRefunded.value),
      metric: period.cancelledRefunded,
    });
  }
  if (typeof snapshot.activeTrains === "number") {
    tiles.push({
      key: "activeTrains",
      label: "Active trains",
      icon: TrainFront,
      value: numberLabel(snapshot.activeTrains),
      note:
        typeof snapshot.totalTrains === "number"
          ? `of ${numberLabel(snapshot.totalTrains)} in the system`
          : "in service",
    });
  }
  if (typeof snapshot.upcomingTripsToday === "number") {
    tiles.push({
      key: "upcomingTripsToday",
      label: "Upcoming trips today",
      icon: CalendarClock,
      value: numberLabel(snapshot.upcomingTripsToday),
      note: "scheduled for today",
    });
  }
  return tiles;
}

export default function AdminDashboardPage() {
  const [range, setRange] = useState("30d");
  const [detailPnr, setDetailPnr] = useState(null);

  const {
    data: statsData,
    loading: statsLoading,
    error: statsError,
    reload: reloadStats,
  } = useFetch(`/admin/stats?range=${range}`);
  const {
    data: bookingsData,
    loading: bookingsLoading,
    error: bookingsError,
    reload: reloadBookings,
  } = useFetch("/admin/bookings?limit=10");

  const stats = statsData ?? null;
  const recent = Array.isArray(bookingsData?.bookings)
    ? bookingsData.bookings.slice(0, 10)
    : [];
  const period = stats?.period ?? {};
  const byStatus = period.byStatus ?? {};
  const byStatusTotal = BY_STATUS.reduce(
    (sum, status) => sum + (Number(byStatus[status.key]) || 0),
    0,
  );
  const attention = stats?.attention ?? {};
  const cancelledTrips = Array.isArray(attention.cancelledTripsToday)
    ? attention.cancelledTripsToday
    : [];
  const expiringPayments = Array.isArray(attention.expiringPayments)
    ? attention.expiringPayments
    : [];
  const unscheduledTrains = Array.isArray(attention.unscheduledTrains)
    ? attention.unscheduledTrains
    : [];
  const attentionClear =
    cancelledTrips.length === 0 &&
    expiringPayments.length === 0 &&
    unscheduledTrains.length === 0;
  const tiles = buildTiles(stats);

  const columns = [
    { key: "pnr", label: "PNR", className: "font-mono font-semibold" },
    {
      key: "route",
      label: "Route",
      render: (b) =>
        b.journey ? `${b.journey.fromCode} → ${b.journey.toCode}` : "—",
    },
    { key: "date", label: "Date", render: (b) => shortDate(b.date) },
    {
      key: "status",
      label: "Status",
      render: (b) => <StatusBadge status={b.status} />,
    },
    {
      key: "fare",
      label: "Fare",
      align: "right",
      render: (b) => money(b.totalFare),
    },
    {
      key: "time",
      label: "Time",
      className: "text-muted-foreground",
      render: (b) => dateTimeLabel(b.createdAt),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      render: (b) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          onClick={() => setDetailPnr(b.pnr)}
        >
          Details
        </Button>
      ),
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground text-sm">
            {RANGE_LABELS[range]} overview of the whole system.
          </p>
        </div>
        <div
          role="group"
          aria-label="Date range"
          className="bg-card flex items-center gap-1 rounded-lg border p-1 shadow-sm"
        >
          {RANGES.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant={range === option.value ? "default" : "ghost"}
              className="h-7 px-2.5"
              aria-pressed={range === option.value}
              onClick={() => setRange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </header>

      {statsError && (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={reloadStats}
            >
              Retry
            </Button>
          }
        >
          Stats: {statsError}
        </Alert>
      )}
      {bookingsError && (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={reloadBookings}
            >
              Retry
            </Button>
          }
        >
          Bookings: {bookingsError}
        </Alert>
      )}

      {/* ---------------- stat tiles ---------------- */}
      <section
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
        aria-label="Key metrics"
      >
        {statsLoading
          ? Array.from({ length: 6 }).map((_, index) => (
              <Card key={`tile-skeleton-${index}`} className="py-4">
                <CardHeader className="px-4">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="mt-3 h-7 w-24" />
                  <Skeleton className="mt-2 h-3 w-28" />
                </CardHeader>
              </Card>
            ))
          : tiles.map((tile) => {
              const Icon = tile.icon;
              return (
                <Card key={tile.key} className="py-4">
                  <CardHeader className="px-4">
                    <div className="flex items-start justify-between gap-2">
                      <CardDescription className="text-muted-foreground text-xs tracking-wide uppercase">
                        {tile.label}
                      </CardDescription>
                      <Icon
                        size={16}
                        className="text-muted-foreground shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="mt-1 text-2xl font-bold tracking-tight">
                      {tile.value}
                    </div>
                    <div className="mt-1">
                      {tile.metric ? (
                        <Delta metric={tile.metric} />
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          {tile.note}
                        </span>
                      )}
                    </div>
                  </CardHeader>
                </Card>
              );
            })}
      </section>

      {/* ---------------- bookings by status ---------------- */}
      {(statsLoading || (stats && stats.period && stats.period.byStatus)) && (
        <Card>
          <CardHeader className="px-4">
            <CardTitle className="text-base">Bookings by status</CardTitle>
            <CardDescription>
              {statsLoading
                ? "Loading…"
                : `${RANGE_LABELS[range]} · ${byStatusTotal} booking${
                    byStatusTotal === 1 ? "" : "s"
                  }`}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-4">
            {statsLoading ? (
              <div className="vstack gap-3">
                <Skeleton className="h-2.5 w-full rounded-full" />
                <Skeleton className="h-5 w-2/3" />
              </div>
            ) : byStatusTotal > 0 ? (
              <div className="vstack gap-3">
                <div
                  className="bg-muted flex h-2.5 w-full overflow-hidden rounded-full"
                  role="img"
                  aria-label="Share of bookings by status"
                >
                  {BY_STATUS.map((status) => {
                    const count = Number(byStatus[status.key]) || 0;
                    if (count <= 0) return null;
                    return (
                      <div
                        key={status.key}
                        className={status.bar}
                        style={{ width: `${(count / byStatusTotal) * 100}%` }}
                        title={`${status.label}: ${count}`}
                      />
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2">
                  {BY_STATUS.map((status) => (
                    <Badge
                      key={status.key}
                      variant="outline"
                      className="gap-1.5 px-2 py-1 text-xs font-normal"
                    >
                      <span
                        className={cn(
                          "inline-block size-2 rounded-full",
                          status.bar,
                        )}
                        aria-hidden="true"
                      />
                      {status.label}
                      <span className="font-semibold">
                        {Number(byStatus[status.key]) || 0}
                      </span>
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                No bookings in this range.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------------- recent bookings ---------------- */}
      <Card>
        <CardHeader className="px-4">
          <CardTitle className="text-base">Recent bookings</CardTitle>
          <CardDescription>
            {bookingsLoading
              ? "Loading…"
              : `The last ${recent.length} booking${recent.length === 1 ? "" : "s"}.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          <div className="hidden md:block">
            <Table
              columns={columns}
              rows={recent}
              rowKey={(b) => b.pnr}
              loading={bookingsLoading}
              loadingLabel="Loading bookings…"
              empty="No bookings yet."
            />
          </div>
          <div className="md:hidden">
            {bookingsLoading ? (
              <div className="vstack gap-2">
                {[0, 1, 2].map((index) => (
                  <Skeleton key={index} className="h-20 w-full rounded-lg" />
                ))}
              </div>
            ) : recent.length === 0 ? (
              <p className="text-muted-foreground py-6 text-center text-sm">
                No bookings yet.
              </p>
            ) : (
              <ul className="vstack gap-2">
                {recent.map((booking) => (
                  <li
                    key={booking.pnr}
                    className="rounded-lg border p-3 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        className="font-mono font-semibold underline-offset-4 hover:underline"
                        onClick={() => setDetailPnr(booking.pnr)}
                      >
                        {booking.pnr}
                      </button>
                      <StatusBadge status={booking.status} />
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span>
                        {booking.journey
                          ? `${booking.journey.fromCode} → ${booking.journey.toCode}`
                          : "—"}{" "}
                        · {shortDate(booking.date)}
                      </span>
                      <span className="font-medium">
                        {money(booking.totalFare)}
                      </span>
                    </div>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {booking.trainName ?? "—"} #{booking.trainNumber ?? "—"}{" "}
                      · {dateTimeLabel(booking.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!bookingsLoading && !bookingsError && recent.length === 0 && (
            <div className="text-muted-foreground mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
              <span>
                No bookings yet. Run{" "}
                <code className="text-foreground font-mono text-xs">
                  npm run seed
                </code>{" "}
                to load sample data, or
              </span>
              <Button asChild variant="outline" size="sm">
                <Link href="/admin/trains">Go to trains</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------- attention panel ---------------- */}
      <Card>
        <CardHeader className="px-4">
          <CardTitle className="text-base">Needs attention</CardTitle>
          <CardDescription>
            Things that may need an admin decision right now.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          {statsLoading ? (
            <div className="vstack gap-2">
              <Skeleton className="h-14 w-full rounded-lg" />
              <Skeleton className="h-14 w-full rounded-lg" />
            </div>
          ) : statsError ? (
            <p className="text-muted-foreground text-sm">
              Attention items unavailable — stats could not be loaded.
            </p>
          ) : attentionClear ? (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <CheckCircle2
                size={16}
                className="text-emerald-600"
                aria-hidden="true"
              />
              All clear — no cancelled trips today, no holds expiring soon, and
              every active train has an upcoming schedule.
            </p>
          ) : (
            <div className="vstack gap-3">
              {cancelledTrips.length > 0 && (
                <div className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center gap-1.5 font-medium">
                    <TriangleAlert
                      size={15}
                      className="text-amber-600"
                      aria-hidden="true"
                    />
                    Cancelled trips today ({cancelledTrips.length})
                  </div>
                  <ul className="text-muted-foreground vstack mt-1 gap-0.5">
                    {cancelledTrips.map((trip, index) => (
                      <li key={`${trip.trainNumber ?? "trip"}-${index}`}>
                        Train {trip.trainNumber ?? "—"} ·{" "}
                        {trip.trainName ?? "—"}
                        {trip.routeName ? ` — ${trip.routeName}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {expiringPayments.length > 0 && (
                <div className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Clock
                      size={15}
                      className="text-amber-600"
                      aria-hidden="true"
                    />
                    Pending payments nearing expiry ({expiringPayments.length})
                  </div>
                  <ul className="text-muted-foreground vstack mt-1 gap-0.5">
                    {expiringPayments.map((payment) => (
                      <li key={payment.pnr}>
                        <button
                          type="button"
                          className="text-foreground font-mono font-semibold underline-offset-4 hover:underline"
                          onClick={() => setDetailPnr(payment.pnr)}
                        >
                          {payment.pnr}
                        </button>{" "}
                        · {money(payment.totalFare)} · expires{" "}
                        {dateTimeLabel(payment.expiresAt)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {unscheduledTrains.length > 0 && (
                <div className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center gap-1.5 font-medium">
                    <TrainFront
                      size={15}
                      className="text-amber-600"
                      aria-hidden="true"
                    />
                    Active trains with no upcoming schedules (
                    {unscheduledTrains.length})
                  </div>
                  <ul className="text-muted-foreground vstack mt-1 gap-0.5">
                    {unscheduledTrains.map((train) => (
                      <li key={train.number}>
                        <span className="text-foreground font-mono">
                          #{train.number}
                        </span>{" "}
                        {train.name} —{" "}
                        <Link
                          href="/admin/schedules"
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Add schedule
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------- quick links ---------------- */}
      <section className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          Quick links
        </span>
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/trains">
            <Plus size={14} aria-hidden="true" />
            Create train
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/schedules">
            <CalendarPlus size={14} aria-hidden="true" />
            Add schedule
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/bookings">
            <Ticket size={14} aria-hidden="true" />
            Manage bookings
          </Link>
        </Button>
      </section>

      <BookingDetailsDialog
        pnr={detailPnr}
        onClose={() => setDetailPnr(null)}
      />
    </div>
  );
}
