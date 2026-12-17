"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { api, q } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import StatusBadge from "@/components/shadcn/status-badge";
import Alert from "@/components/shadcn/banner";
import Table from "@/components/shadcn/data-table";
import Select from "@/components/shadcn/select";
import BookingDetailsDialog from "@/components/shadcn/booking-details-dialog";
import { Button } from "@/components/shadcn/button";
import { Label } from "@/components/shadcn/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import {
  canCancel,
  dateTimeLabel,
  money,
  shortDate,
} from "@/lib/format";

const STATUSES = ["", "PENDING_PAYMENT", "BOOKED", "CANCELLED", "REFUNDED"];

export default function AdminBookingsPage() {
  const [status, setStatus] = useState("");

  // detail dialog (admin reads any booking — no phone needed)
  const [detailPnr, setDetailPnr] = useState(null);

  // cancel dialog (server applies the refund tiers)
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [cancelResult, setCancelResult] = useState(null);

  const query = status ? `?status=${q(status)}` : "";
  const { data, loading, error, reload } = useFetch(`/admin/bookings${query}`);
  const bookings = Array.isArray(data?.bookings) ? data.bookings : [];

  function askCancel(row) {
    setCancelError("");
    setCancelTarget(row);
  }

  async function confirmCancel() {
    if (!cancelTarget || cancelBusy) return;
    setCancelBusy(true);
    setCancelError("");
    try {
      const res = await api(`/bookings/${q(cancelTarget.pnr)}/cancel`, {
        method: "POST",
        body: {},
      });
      setCancelTarget(null);
      setCancelResult(res);
      await reload();
    } catch (err) {
      // 400 (already departed / not cancellable / race) shown verbatim.
      setCancelError(err.message);
    } finally {
      setCancelBusy(false);
    }
  }

  const columns = [
    { key: "pnr", label: "PNR", className: "font-mono font-semibold" },
    {
      key: "train",
      label: "Train",
      render: (b) => (
        <>
          <div className="font-medium">{b.trainName}</div>
          <div className="text-muted-foreground text-xs">#{b.trainNumber}</div>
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
            <div className="text-emerald-600 text-xs">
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
      className: "text-muted-foreground",
      render: (b) => dateTimeLabel(b.createdAt),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (b) => (
        <div className="flex flex-wrap justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={() => setDetailPnr(b.pnr)}
          >
            Details
          </Button>
          {canCancel(b.status) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive h-7 px-2"
              onClick={() => askCancel(b)}
            >
              Cancel
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Bookings</h1>
          <p className="text-muted-foreground text-sm">
            {loading ? "Loading…" : `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="status-filter">Status</Label>
          <Select
            id="status-filter"
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {STATUSES.map((value) => (
              <option key={value || "all"} value={value}>
                {value ? value.replace(/_/g, " ") : "All statuses"}
              </option>
            ))}
          </Select>
        </div>
      </header>

      {error && (
        <Alert variant="error">
          <CircleAlert aria-hidden="true" />
          {error}
        </Alert>
      )}

      {cancelResult && (
        <Alert variant="success" onDismiss={() => setCancelResult(null)}>
          {cancelResult.refund?.amount > 0
            ? `Booking ${cancelResult.booking?.pnr ?? ""} cancelled — refund of ${money(cancelResult.refund.amount)} (${cancelResult.refund.percent}%) recorded.`
            : `Booking ${cancelResult.booking?.pnr ?? ""} cancelled — no refund applied.`}
        </Alert>
      )}

      <Table
        columns={columns}
        rows={bookings}
        rowKey={(b) => b.pnr}
        loading={loading}
        loadingLabel="Loading bookings…"
        empty={`No bookings${
          status ? ` with status ${status.replace(/_/g, " ")}` : ""
        }.`}
      />

      {/* ---------------- booking detail dialog ---------------- */}
      <BookingDetailsDialog
        pnr={detailPnr}
        onClose={() => setDetailPnr(null)}
      />

      {/* ---------------- cancel dialog ---------------- */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(next) => {
          if (!next && !cancelBusy) setCancelTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {cancelTarget
                ? `Cancel booking ${cancelTarget.pnr}?`
                : "Cancel booking?"}
            </DialogTitle>
            <DialogDescription>
              The seats are released immediately.
            </DialogDescription>
          </DialogHeader>

          <div className="text-muted-foreground vstack gap-2 text-sm">
            {cancelError && <p className="text-destructive">{cancelError}</p>}
            {cancelTarget && (
              <p>
                {cancelTarget.trainName} ({cancelTarget.trainNumber}) on{" "}
                {shortDate(cancelTarget.date)} —{" "}
                {cancelTarget.journey
                  ? `${cancelTarget.journey.fromCode} → ${cancelTarget.journey.toCode}`
                  : ""}
                .
              </p>
            )}
            <p>
              Refund follows the tiers: more than 48 h before departure → 90 %,
              more than 12 h → 50 %, 12 h or less → 0 %.
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCancelTarget(null)}
              disabled={cancelBusy}
            >
              Keep booking
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={confirmCancel}
              disabled={cancelBusy}
            >
              {cancelBusy ? "Cancelling…" : "Cancel booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
