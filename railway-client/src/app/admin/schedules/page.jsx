"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import Alert from "@/components/ui/Alert";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Field from "@/components/ui/Field";
import FormPanel from "@/components/ui/FormPanel";
import Table from "@/components/ui/Table";
import { dayString, shortDate } from "@/lib/format";

// Trips are instantiated from route × train × date. The server enforces
// the hard rules (operating day, one train per date, no past dates); this
// page offers the picker, the filters, delay entry and cancellation.
const STATUSES = ["", "SCHEDULED", "CANCELLED", "COMPLETED"];

const TRIP_BADGE = {
  SCHEDULED: "badge-success",
  CANCELLED: "badge-neutral",
  COMPLETED: "badge-info",
};

export default function AdminSchedulesPage() {
  const [date, setDate] = useState("");
  const [train, setTrain] = useState("");
  const [status, setStatus] = useState("");
  const [form, setForm] = useState({
    routeCode: "",
    trainNumber: "",
    serviceDate: "",
  });
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // delay dialog
  const [delayTrip, setDelayTrip] = useState(null);
  const [delayValue, setDelayValue] = useState("");
  const [delayBusy, setDelayBusy] = useState(false);
  const [delayError, setDelayError] = useState("");

  // cancel dialog (reason optional, seats released server-side)
  const [cancelTarget, setCancelTarget] = useState(null);
  const [reason, setReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");

  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (train) params.set("train", train);
  if (status) params.set("status", status);
  const query = params.size > 0 ? `?${params.toString()}` : "";

  const {
    data: tripsPayload,
    loading,
    error: tripsError,
    reload,
  } = useFetch(`/admin/trips${query}`);
  const { data: routesPayload } = useFetch("/admin/routes");
  const { data: trainsPayload } = useFetch("/admin/trains");

  const trips = Array.isArray(tripsPayload?.trips) ? tripsPayload.trips : [];
  const routes = (Array.isArray(routesPayload?.routes) ? routesPayload.routes : [])
    .filter((r) => r.active !== false);
  const trains = (Array.isArray(trainsPayload?.trains) ? trainsPayload.trains : [])
    .filter((t) => t.active !== false);

  const hasFilters = Boolean(date || train || status);

  function resetFilters() {
    setDate("");
    setTrain("");
    setStatus("");
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!form.routeCode) return setFormError("Choose a route.");
    if (!form.trainNumber) return setFormError("Choose a train.");
    if (!form.serviceDate) return setFormError("Choose a service date.");
    if (form.serviceDate < dayString(0))
      return setFormError("Service date cannot be in the past.");

    setBusy(true);
    setFormError("");
    setNotice("");
    try {
      const res = await api("/admin/trips", { method: "POST", body: form });
      setNotice(
        `Trip created: ${res.trip.trainNumber} on ${shortDate(res.trip.serviceDate)} (${res.trip.routeCode}).`,
      );
      setForm({ routeCode: "", trainNumber: "", serviceDate: "" });
      await reload();
    } catch (err) {
      // 409 (train already runs that day / duplicate) shown verbatim.
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function askDelay(trip) {
    setDelayError("");
    setDelayValue(String(trip.delayMinutes ?? 0));
    setDelayTrip(trip);
  }

  async function confirmDelay() {
    if (!delayTrip || delayBusy) return;
    if (delayValue.trim() === "") {
      setDelayError("Enter the delay in minutes (0–1440).");
      return;
    }
    const minutes = Number(delayValue);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
      setDelayError("Delay must be a whole number of minutes between 0 and 1440.");
      return;
    }
    setDelayBusy(true);
    setDelayError("");
    try {
      await api(`/admin/trips/${encodeURIComponent(delayTrip.id)}`, {
        method: "PATCH",
        body: { delayMinutes: minutes },
      });
      setDelayTrip(null);
      setNotice(`Trip delayed by ${minutes} minute${minutes === 1 ? "" : "s"}.`);
      await reload();
    } catch (err) {
      setDelayError(err.message);
    } finally {
      setDelayBusy(false);
    }
  }

  function askCancel(trip) {
    setCancelError("");
    setReason("");
    setCancelTarget(trip);
  }

  async function confirmCancel() {
    if (!cancelTarget || cancelBusy) return;
    setCancelBusy(true);
    setCancelError("");
    try {
      const res = await api(
        `/admin/trips/${encodeURIComponent(cancelTarget.id)}/cancel`,
        { method: "POST", body: reason.trim() ? { reason: reason.trim() } : {} },
      );
      setCancelTarget(null);
      setNotice(
        `Trip cancelled — ${res.released} seat claim${res.released === 1 ? "" : "s"} released.`,
      );
      await reload();
    } catch (err) {
      // 409 (not scheduled / concurrent change) shown verbatim.
      setCancelError(err.message);
    } finally {
      setCancelBusy(false);
    }
  }

  const columns = [
    { key: "date", label: "Date", render: (trip) => shortDate(trip.serviceDate) },
    {
      key: "train",
      label: "Train",
      render: (trip) => (
        <>
          <div className="font-medium">{trip.trainName}</div>
          <div className="hint font-mono">#{trip.trainNumber}</div>
        </>
      ),
    },
    {
      key: "route",
      label: "Route",
      render: (trip) => (
        <>
          <div className="font-mono text-xs font-semibold">{trip.routeCode}</div>
          <div className="hint">{trip.routeName}</div>
        </>
      ),
    },
    {
      key: "departure",
      label: "Origin departure",
      render: (trip) => (
        <>
          <span className="font-mono font-medium">{trip.originDepartureHhMm}</span>
          <div className="hint">Dhaka time</div>
        </>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (trip) => (
        <>
          <span
            className={`badge badge-sm ${TRIP_BADGE[trip.status] || "badge-ghost"}`}
          >
            {trip.status}
          </span>
          {trip.status === "CANCELLED" && trip.cancelledReason && (
            <div className="hint">{trip.cancelledReason}</div>
          )}
        </>
      ),
    },
    {
      key: "delay",
      label: "Delay",
      render: (trip) =>
        trip.delayMinutes > 0 ? (
          <span className="badge badge-warning badge-sm">
            +{trip.delayMinutes} min
          </span>
        ) : (
          <span className="hint">—</span>
        ),
    },
    { key: "bookings", label: "Bookings", render: (trip) => trip.bookings ?? 0 },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (trip) =>
        trip.status === "SCHEDULED" ? (
          <div className="flex flex-wrap justify-end gap-1">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => askDelay(trip)}
            >
              Delay
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs text-error"
              onClick={() => askCancel(trip)}
            >
              Cancel
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Schedules</h1>
          <p className="muted text-sm">
            {loading
              ? "Loading…"
              : `${trips.length} trip${trips.length === 1 ? "" : "s"}${hasFilters ? " matching filters" : ""}`}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="field-label mb-0" htmlFor="trip-date">
              Date
            </label>
            <input
              id="trip-date"
              className="input-box w-auto"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label mb-0" htmlFor="trip-train">
              Train
            </label>
            <select
              id="trip-train"
              className="select-box w-auto"
              value={train}
              onChange={(e) => setTrain(e.target.value)}
            >
              <option value="">All trains</option>
              {trains.map((t) => (
                <option key={t.number} value={t.number}>
                  {t.number} — {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label mb-0" htmlFor="trip-status">
              Status
            </label>
            <select
              id="trip-status"
              className="select-box w-auto"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUSES.map((value) => (
                <option key={value || "all"} value={value}>
                  {value || "All statuses"}
                </option>
              ))}
            </select>
          </div>
          {hasFilters && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={resetFilters}
            >
              Clear
            </button>
          )}
        </div>
      </header>

      {notice && (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      )}

      {/* ---------------- create trip form ---------------- */}
      <FormPanel
        title="Schedule a trip"
        onSubmit={submit}
        busy={busy}
        error={formError}
        submitLabel="Create trip"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Route" htmlFor="mk-route">
            <select
              id="mk-route"
              className="select-box"
              value={form.routeCode}
              onChange={(e) => setForm({ ...form, routeCode: e.target.value })}
            >
              <option value="">Select…</option>
              {routes.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.code} — {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Train" htmlFor="mk-train">
            <select
              id="mk-train"
              className="select-box"
              value={form.trainNumber}
              onChange={(e) => setForm({ ...form, trainNumber: e.target.value })}
            >
              <option value="">Select…</option>
              {trains.map((t) => (
                <option key={t.number} value={t.number}>
                  {t.number} — {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Service date" htmlFor="mk-date">
            <input
              id="mk-date"
              className="input-box"
              type="date"
              min={dayString(0)}
              value={form.serviceDate}
              onChange={(e) => setForm({ ...form, serviceDate: e.target.value })}
            />
          </Field>
        </div>
        <p className="hint">
          The date must fall on one of the route&apos;s operating days, and a
          train runs at most once per date.
        </p>
      </FormPanel>

      {/* ---------------- trips table ---------------- */}
      <section className="vstack">
        <h2 className="section-title">Scheduled trips</h2>
        {tripsError && <Alert variant="error">{tripsError}</Alert>}
        <Table
          columns={columns}
          rows={trips}
          rowKey={(trip) => trip.id}
          loading={loading}
          loadingLabel="Loading trips…"
          empty={
            hasFilters
              ? "No trips match these filters."
              : "No trips yet — schedule one with the form above."
          }
        />
      </section>

      <ConfirmDialog
        open={Boolean(delayTrip)}
        title={
          delayTrip
            ? `Delay ${delayTrip.trainNumber} on ${shortDate(delayTrip.serviceDate)}?`
            : "Delay trip"
        }
        confirmLabel="Apply delay"
        busy={delayBusy}
        onConfirm={confirmDelay}
        onCancel={() => setDelayTrip(null)}
      >
        <div className="vstack gap-2">
          {delayError && <p className="text-error">{delayError}</p>}
          <p>Minutes behind schedule (0–1440).</p>
          <input
            type="number"
            min="0"
            max="1440"
            step="1"
            className="input-box"
            value={delayValue}
            onChange={(e) => setDelayValue(e.target.value)}
            aria-label="Delay in minutes"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={
          cancelTarget
            ? `Cancel trip ${cancelTarget.trainNumber} on ${shortDate(cancelTarget.serviceDate)}?`
            : "Cancel trip"
        }
        confirmLabel="Cancel trip"
        danger
        busy={cancelBusy}
        onConfirm={confirmCancel}
        onCancel={() => setCancelTarget(null)}
      >
        <div className="vstack gap-2">
          {cancelError && <p className="text-error">{cancelError}</p>}
          <p>
            Held seats are released; ticketed passengers keep their bookings
            and cancel their own for a refund.
          </p>
          <label className="field-label" htmlFor="cancel-reason">
            Reason (optional, shown to admins)
          </label>
          <input
            id="cancel-reason"
            className="input-box"
            value={reason}
            placeholder="Engineering work"
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
