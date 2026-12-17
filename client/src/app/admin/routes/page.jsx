"use client";

import { useState } from "react";
import { CircleAlert, Plus } from "lucide-react";
import { api } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import Alert from "@/components/shadcn/banner";
import ConfirmDialog from "@/components/shadcn/confirm-dialog";
import Field from "@/components/shadcn/field";
import FormPanel from "@/components/shadcn/form-panel";
import Table from "@/components/shadcn/data-table";
import Select from "@/components/shadcn/select";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { DAY_FULL_NAMES, daysLabel } from "@/lib/format";

// A route is the timetable template: origin departure, operating days and
// ordered stops with minute offsets from that departure. Trips snapshot
// these stops when created, so once a route has trips its stops and days
// are locked server-side (409) — the form disables them here too.
const EMPTY_FORM = {
  code: "",
  name: "",
  originDepartureTime: "06:00",
  days: [0, 1, 2, 3, 4, 5, 6],
  stops: [
    { stationCode: "", arrivalOffset: null, departureOffset: null, km: "0" },
    { stationCode: "", arrivalOffset: null, departureOffset: null, km: "0" },
  ],
};

const CODE_RE = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "HH:MM" → minutes since midnight, or null when unparseable. */
function minutesOf(hhmm) {
  const m = TIME_RE.exec(String(hhmm || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutes after origin → clock time (wraps past midnight, 24h dial). */
function timeAfter(originMin, offset) {
  if (offset === null || offset === undefined) return "";
  const total = (originMin + Number(offset)) % 1440;
  const h = String(Math.floor(total / 60)).padStart(2, "0");
  const m = String(total % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/** Clock time → minutes after origin (05:30 with a 22:00 origin → 450). */
function offsetAfter(originMin, timeMin) {
  const delta = timeMin - originMin;
  return delta < 0 ? delta + 1440 : delta;
}

function toForm(route) {
  const originMin = minutesOf(route.originDepartureTime) ?? 0;
  return {
    code: route.code,
    name: route.name,
    originDepartureTime: route.originDepartureTime,
    days: Array.isArray(route.operatingDays) ? [...route.operatingDays] : [],
    stops: (route.stops || []).map((s) => ({
      stationCode: s.stationCode,
      arrivalOffset:
        s.arrivalOffsetMin === null || s.arrivalOffsetMin === undefined
          ? null
          : s.arrivalOffsetMin,
      departureOffset: s.departureOffsetMin ?? null,
      km: String(s.kmFromOrigin ?? 0),
    })),
  };
}

export default function AdminRoutesPage() {
  const [editingCode, setEditingCode] = useState(null);
  const [editingTrips, setEditingTrips] = useState(0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // { kind, route }
  const [actionBusy, setActionBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");

  const {
    data: routesPayload,
    loading,
    error: routesError,
    reload,
  } = useFetch("/admin/routes");
  const { data: stationsPayload } = useFetch("/stations");

  const routes = Array.isArray(routesPayload?.routes) ? routesPayload.routes : [];
  const stations = Array.isArray(stationsPayload?.stations)
    ? stationsPayload.stations
    : [];

  const originMin = minutesOf(form.originDepartureTime) ?? 0;
  const layoutLocked = editingCode !== null && editingTrips > 0;

  function startCreate() {
    setEditingCode(null);
    setEditingTrips(0);
    setForm(EMPTY_FORM);
    setFormError("");
    setNotice("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function startEdit(route) {
    setEditingCode(route.code);
    setEditingTrips(route.trips || 0);
    setForm(toForm(route));
    setFormError("");
    setNotice("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function toggleDay(day) {
    setForm((prev) => ({
      ...prev,
      days: prev.days.includes(day)
        ? prev.days.filter((d) => d !== day)
        : [...prev.days, day],
    }));
  }

  function setStopRow(index, patch) {
    setForm((prev) => ({
      ...prev,
      stops: prev.stops.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  }

  function validate() {
    const code = form.code.trim().toUpperCase();
    if (!CODE_RE.test(code) || code.length < 2 || code.length > 20)
      return "Code must be 2–20 letters, digits or single dashes (e.g. DHK-CTG).";
    if (!form.name.trim()) return "Route name is required.";
    if (minutesOf(form.originDepartureTime) === null)
      return "Origin departure must be HH:MM.";
    if (form.days.length === 0) return "Select at least one operating day.";
    if (form.stops.length < 2) return "A route needs at least 2 stops.";

    const seen = new Set();
    for (let i = 0; i < form.stops.length; i += 1) {
      const s = form.stops[i];
      if (!s.stationCode) return `Stop ${i + 1}: choose a station.`;
      if (seen.has(s.stationCode))
        return `Stop ${i + 1}: ${s.stationCode} is already in the route.`;
      seen.add(s.stationCode);
      if (s.km === "" || !Number.isInteger(Number(s.km)) || Number(s.km) < 0)
        return `Stop ${i + 1}: distance must be a whole number of km (0 or more).`;
      if (i > 0) {
        if (s.arrivalOffset === null)
          return `Stop ${i + 1}: arrival time is required.`;
        if (s.departureOffset === null)
          return `Stop ${i + 1}: departure time is required.`;
      }
    }
    return "";
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const problem = validate();
    if (problem) {
      setFormError(problem);
      return;
    }

    const body = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      originDepartureTime: form.originDepartureTime,
      operatingDays: [...form.days].sort((a, b) => a - b),
      stops: form.stops.map((row, i) => ({
        stationCode: row.stationCode,
        arrivalOffsetMin: i === 0 ? null : row.arrivalOffset,
        departureOffsetMin: i === 0 ? 0 : row.departureOffset,
        kmFromOrigin: Number(row.km),
      })),
    };

    setBusy(true);
    setFormError("");
    setNotice("");
    let message;
    try {
      if (editingCode) {
        await api(`/admin/routes/${encodeURIComponent(editingCode)}`, {
          method: "PATCH",
          body,
        });
        message = `Route ${editingCode} updated.`;
      } else {
        await api("/admin/routes", { method: "POST", body });
        message = `Route ${body.code} created.`;
      }
      startCreate();
      setNotice(message);
      await reload();
    } catch (err) {
      // 409 (layout locked by trips) is surfaced verbatim.
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Reactivating is benign — no dialog. Deactivate/delete go through the
  // shared ConfirmDialog so 409s (trips exist) surface inline and can be
  // retried without losing the context.
  async function reactivate(route) {
    setActionError("");
    setNotice("");
    try {
      await api(`/admin/routes/${encodeURIComponent(route.code)}`, {
        method: "PATCH",
        body: { active: true },
      });
      setNotice(`Route ${route.code} reactivated.`);
      await reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  function toggleActive(route) {
    if (route.active === false) {
      reactivate(route);
    } else {
      setDialogError("");
      setPendingAction({ kind: "deactivate", route });
    }
  }

  function askDelete(route) {
    setDialogError("");
    setPendingAction({ kind: "delete", route });
  }

  async function confirmAction() {
    if (!pendingAction || actionBusy) return;
    const { kind, route } = pendingAction;
    setActionBusy(true);
    setDialogError("");
    try {
      if (kind === "delete") {
        await api(`/admin/routes/${encodeURIComponent(route.code)}`, {
          method: "DELETE",
        });
      } else {
        await api(`/admin/routes/${encodeURIComponent(route.code)}`, {
          method: "PATCH",
          body: { active: false },
        });
      }
      setPendingAction(null);
      setNotice(
        kind === "delete"
          ? `Route ${route.code} deleted.`
          : `Route ${route.code} deactivated.`,
      );
      if (kind === "delete" && editingCode === route.code) startCreate();
      await reload();
    } catch (err) {
      // 409 (trips exist → deactivate instead) stays in the dialog, verbatim.
      setDialogError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  const columns = [
    { key: "code", label: "Code", className: "font-mono font-semibold" },
    { key: "name", label: "Name", className: "font-medium" },
    {
      key: "originDepartureTime",
      label: "Origin dep.",
      className: "font-mono text-xs",
    },
    {
      key: "days",
      label: "Days",
      className: "text-xs",
      render: (route) => daysLabel(route.operatingDays || []),
    },
    {
      key: "stops",
      label: "Stops",
      className: "text-xs",
      render: (route) =>
        (route.stops || []).map((s) => s.stationCode).join(" → ") || "—",
    },
    {
      key: "trips",
      label: "Trips",
      render: (route) => (
        <Badge
          className={`px-1.5 py-0.5 text-[11px] ${
            route.trips > 0
              ? "border-transparent bg-sky-600 text-white"
              : "bg-slate-100 text-slate-600"
          }`}
        >
          {route.trips ?? 0}
        </Badge>
      ),
    },
    {
      key: "active",
      label: "Status",
      render: (route) => (
        <Badge
          className={`px-1.5 py-0.5 text-[11px] ${
            route.active === false
              ? "border-transparent bg-slate-500 text-white"
              : "border-transparent bg-emerald-600 text-white"
          }`}
        >
          {route.active === false ? "Inactive" : "Active"}
        </Badge>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (route) => (
        <div className="flex flex-wrap justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={() => startEdit(route)}
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={() => toggleActive(route)}
          >
            {route.active === false ? "Reactivate" : "Deactivate"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive h-7 px-2"
            onClick={() => askDelete(route)}
          >
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Routes</h1>
          <p className="text-muted-foreground text-sm">
            {loading
              ? "Loading…"
              : `${routes.length} route${routes.length === 1 ? "" : "s"} — timetable templates trips are made from`}
          </p>
        </div>
        {editingCode && (
          <Button type="button" variant="outline" size="sm" onClick={startCreate}>
            <Plus size={16} aria-hidden="true" />
            New route
          </Button>
        )}
      </header>

      {notice && (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      )}
      {actionError && (
        <Alert variant="error" onDismiss={() => setActionError("")}>
          {actionError}
        </Alert>
      )}

      {/* ---------------- create / edit form ---------------- */}
      <FormPanel
        title={editingCode ? `Edit route ${editingCode}` : "Create route"}
        onSubmit={submit}
        busy={busy}
        error={formError}
        submitLabel={editingCode ? "Save changes" : "Create route"}
        onCancel={editingCode ? startCreate : undefined}
      >
        {layoutLocked && (
          <Alert variant="warning">
            This route has scheduled trips — stops and operating days are
            locked. Name, origin time and status can still change.
          </Alert>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Code" htmlFor="rt-code">
            <Input
              id="rt-code"
              className="font-mono uppercase"
              value={form.code}
              placeholder="DHK-CTG"
              maxLength={20}
              disabled={Boolean(editingCode)}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </Field>
          <Field label="Name" htmlFor="rt-name" className="sm:col-span-2">
            <Input
              id="rt-name"
              value={form.name}
              placeholder="Dhaka to Chattogram"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="Origin departure" htmlFor="rt-origin">
            <Input
              id="rt-origin"
              type="time"
              value={form.originDepartureTime}
              onChange={(e) =>
                setForm({ ...form, originDepartureTime: e.target.value })
              }
            />
          </Field>
        </div>

        <fieldset disabled={layoutLocked}>
          <legend className="text-sm font-medium">Operating days</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {DAY_FULL_NAMES.map((label, day) => (
              <label
                key={label}
                className="flex cursor-pointer items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  className="accent-primary size-4 rounded border-input"
                  checked={form.days.includes(day)}
                  onChange={() => toggleDay(day)}
                />
                {label.slice(0, 3)}
              </label>
            ))}
          </div>
        </fieldset>

        {/* stops */}
        <fieldset
          disabled={layoutLocked}
          className="vstack rounded-xl border border-border p-3"
        >
          <legend className="text-primary px-1 text-sm font-semibold">
            Stops
          </legend>
          <p className="text-muted-foreground text-sm">
            Times are clock times on the route&apos;s own dial — the first
            stop departs at the origin time, later stops show their minutes
            after it. Distances are km from the origin.
          </p>
          {form.stops.map((row, index) => (
            <div
              key={`stop-${index}`}
              className="grid items-end gap-3 sm:grid-cols-[1.5fr_1fr_1fr_1fr_auto]"
            >
              <Field
                label={index === 0 ? "Origin station" : `Stop ${index + 1}`}
                htmlFor={`stop-${index}`}
              >
                <Select
                  id={`stop-${index}`}
                  value={row.stationCode}
                  onChange={(e) => setStopRow(index, { stationCode: e.target.value })}
                >
                  <option value="">Select…</option>
                  {stations.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Arrival"
                htmlFor={`arr-${index}`}
                hint={
                  index > 0 && row.arrivalOffset >= 1440 ? "+1 day" : undefined
                }
              >
                <Input
                  id={`arr-${index}`}
                  type="time"
                  disabled={index === 0}
                  value={index === 0 ? "" : timeAfter(originMin, row.arrivalOffset)}
                  onChange={(e) => {
                    const mins = minutesOf(e.target.value);
                    setStopRow(index, {
                      arrivalOffset: mins === null ? null : offsetAfter(originMin, mins),
                    });
                  }}
                />
              </Field>
              <Field
                label="Departure"
                htmlFor={`dep-${index}`}
                hint={
                  index > 0 && row.departureOffset >= 1440
                    ? "+1 day"
                    : undefined
                }
              >
                <Input
                  id={`dep-${index}`}
                  type="time"
                  disabled={index === 0}
                  value={
                    index === 0
                      ? form.originDepartureTime
                      : timeAfter(originMin, row.departureOffset)
                  }
                  onChange={(e) => {
                    const mins = minutesOf(e.target.value);
                    setStopRow(index, {
                      departureOffset:
                        mins === null ? null : offsetAfter(originMin, mins),
                    });
                  }}
                />
              </Field>
              <Field label="km from origin" htmlFor={`km-${index}`}>
                <Input
                  id={`km-${index}`}
                  type="number"
                  min="0"
                  value={row.km}
                  onChange={(e) => setStopRow(index, { km: e.target.value })}
                />
              </Field>
              <div className="pb-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  disabled={form.stops.length <= 2}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      stops: prev.stops.filter((_, i) => i !== index),
                    }))
                  }
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  stops: [
                    ...prev.stops,
                    {
                      stationCode: "",
                      arrivalOffset: null,
                      departureOffset: null,
                      km: "0",
                    },
                  ],
                }))
              }
            >
              <Plus size={16} aria-hidden="true" />
              Add stop
            </Button>
          </div>
        </fieldset>

      </FormPanel>

      {/* ---------------- routes table ---------------- */}
      <section className="vstack">
        <h2 className="text-muted-foreground text-sm font-semibold tracking-wide uppercase">
          All routes
        </h2>
        {routesError && (
          <Alert variant="error">
            <CircleAlert aria-hidden="true" />
            {routesError}
          </Alert>
        )}
        <Table
          columns={columns}
          rows={routes}
          rowKey={(route) => route.code}
          loading={loading}
          loadingLabel="Loading routes…"
          empty="No routes yet — create one with the form above."
        />
      </section>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.kind === "delete" ? "Delete" : "Deactivate"} route ${pendingAction.route.code}?`
            : "Confirm"
        }
        confirmLabel={pendingAction?.kind === "delete" ? "Delete" : "Deactivate"}
        danger
        busy={actionBusy}
        onConfirm={confirmAction}
        onCancel={() => setPendingAction(null)}
      >
        {pendingAction && (
          <div className="vstack gap-2">
            {dialogError && <p className="text-destructive">{dialogError}</p>}
            <p>
              {pendingAction.kind === "delete"
                ? `Delete route ${pendingAction.route.code} (${pendingAction.route.name}) permanently? This fails once the route has scheduled trips — deactivate it instead.`
                : `Deactivate route ${pendingAction.route.code}? It will stop appearing in search results; scheduled trips are kept.`}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
