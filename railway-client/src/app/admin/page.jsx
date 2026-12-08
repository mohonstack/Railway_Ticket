"use client";

import Link from "next/link";
import { q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import Alert from "@/components/ui/Alert";
import Table from "@/components/ui/Table";
import { money, shortDate } from "@/lib/format";

const STAT_CARDS = [
  { key: "stations", label: "Stations" },
  { key: "trains", label: "Trains" },
  { key: "bookings", label: "Bookings" },
  { key: "passengers", label: "Passengers" },
];

const BOOKING_COLUMNS = [
  { key: "pnr", label: "PNR", className: "font-mono font-semibold" },
  { key: "train", label: "Train", render: (b) => b.trainName || b.trainNumber },
  { key: "date", label: "Date", render: (b) => shortDate(b.date) },
  { key: "classCode", label: "Class" },
  {
    key: "passengers",
    label: "Passengers",
    render: (b) => b.passengers?.length ?? "—",
  },
  {
    key: "totalFare",
    label: "Fare",
    align: "right",
    render: (b) => money(b.totalFare),
  },
  { key: "status", label: "Status", render: (b) => <StatusBadge status={b.status} /> },
  {
    key: "view",
    label: "",
    align: "right",
    render: (b) => (
      <Link href={`/ticket?pnr=${q(b.pnr)}`} className="btn btn-ghost btn-xs">
        View
      </Link>
    ),
  },
];

export default function AdminDashboardPage() {
  const { data: statsData, error: statsError } = useFetch("/admin/stats");
  const {
    data: bookingsData,
    loading: bookingsLoading,
    error: bookingsError,
  } = useFetch("/admin/bookings");

  const stats = statsData || null;
  const bookings = Array.isArray(bookingsData?.bookings)
    ? bookingsData.bookings
    : [];
  const errors = [
    statsError && `Stats: ${statsError}`,
    bookingsError && `Bookings: ${bookingsError}`,
  ].filter(Boolean);

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="muted text-sm">Overview of the whole system.</p>
        </div>
        <Link href="/admin/bookings" className="btn btn-sm btn-outline">
          Manage bookings
        </Link>
      </header>

      {errors.length > 0 && <Alert variant="error">{errors.join(" · ")}</Alert>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {STAT_CARDS.map((card) => (
          <div key={card.key} className="panel panel-tight">
            <div className="muted text-xs uppercase tracking-wide">
              {card.label}
            </div>
            <div className="mt-1 text-3xl font-bold text-primary">
              {stats ? Number(stats[card.key] ?? 0).toLocaleString("en-US") : "…"}
            </div>
          </div>
        ))}
        <div className="panel panel-tight">
          <div className="muted text-xs uppercase tracking-wide">Revenue</div>
          <div className="mt-1 text-3xl font-bold text-secondary">
            {stats ? money(stats.revenue) : "…"}
          </div>
        </div>
      </section>

      <section className="vstack">
        <h2 className="section-title">Recent bookings</h2>
        <Table
          columns={BOOKING_COLUMNS}
          rows={bookings.slice(0, 10)}
          rowKey={(b) => b.pnr}
          loading={bookingsLoading}
          loadingLabel="Loading bookings…"
          empty="No bookings yet."
        />
        {bookings.length > 0 && (
          <p className="hint">
            Showing the {Math.min(10, bookings.length)} most recent of{" "}
            {bookings.length} booking{bookings.length === 1 ? "" : "s"}.
          </p>
        )}
      </section>
    </div>
  );
}
