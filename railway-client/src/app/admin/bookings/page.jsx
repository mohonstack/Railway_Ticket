"use client";

import { useState } from "react";
import Link from "next/link";
import { q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import Alert from "@/components/ui/Alert";
import Table from "@/components/ui/Table";
import { dateTimeLabel, money, shortDate } from "@/lib/format";

const STATUSES = ["", "PENDING_PAYMENT", "BOOKED", "CANCELLED", "REFUNDED"];

const BOOKING_COLUMNS = [
  { key: "pnr", label: "PNR", className: "font-mono font-semibold" },
  {
    key: "train",
    label: "Train",
    render: (b) => (
      <>
        <div className="font-medium">{b.trainName}</div>
        <div className="hint">#{b.trainNumber}</div>
      </>
    ),
  },
  { key: "date", label: "Date", render: (b) => shortDate(b.date) },
  {
    key: "route",
    label: "Route",
    render: (b) =>
      b.journey ? `${b.journey.fromCode} → ${b.journey.toCode}` : "—",
  },
  { key: "classCode", label: "Class" },
  {
    key: "passengers",
    label: "Passengers",
    render: (b) => b.passengers?.length ?? "—",
  },
  { key: "phone", label: "Phone", render: (b) => b.phone || "—" },
  {
    key: "fare",
    label: "Fare",
    align: "right",
    render: (b) => (
      <>
        {money(b.totalFare)}
        {typeof b.refundAmount === "number" && b.refundAmount > 0 && (
          <div className="hint text-signal-ok">
            refund {money(b.refundAmount)}
          </div>
        )}
      </>
    ),
  },
  { key: "status", label: "Status", render: (b) => <StatusBadge status={b.status} /> },
  {
    key: "created",
    label: "Created",
    className: "hint",
    render: (b) => dateTimeLabel(b.createdAt),
  },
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

export default function AdminBookingsPage() {
  const [status, setStatus] = useState("");

  const query = status ? `?status=${q(status)}` : "";
  const { data, loading, error } = useFetch(`/admin/bookings${query}`);
  const bookings = Array.isArray(data?.bookings) ? data.bookings : [];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Bookings</h1>
          <p className="muted text-sm">
            {loading ? "Loading…" : `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="field-label mb-0" htmlFor="status-filter">
            Status
          </label>
          <select
            id="status-filter"
            className="select-box w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {STATUSES.map((value) => (
              <option key={value || "all"} value={value}>
                {value ? value.replace(/_/g, " ") : "All statuses"}
              </option>
            ))}
          </select>
        </div>
      </header>

      {error && <Alert variant="error">{error}</Alert>}

      <Table
        columns={BOOKING_COLUMNS}
        rows={bookings}
        rowKey={(b) => b.pnr}
        loading={loading}
        loadingLabel="Loading bookings…"
        empty={`No bookings${
          status ? ` with status ${status.replace(/_/g, " ")}` : ""
        }.`}
      />
    </div>
  );
}
