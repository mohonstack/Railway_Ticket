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
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";

const EMPTY = { code: "", name: "", city: "" };

export default function AdminStationsPage() {
  const [form, setForm] = useState(EMPTY);
  const [editingCode, setEditingCode] = useState(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // { kind, station }
  const [actionBusy, setActionBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");

  const {
    data,
    loading,
    error: listError,
    reload,
  } = useFetch("/admin/stations");
  const stations = Array.isArray(data?.stations) ? data.stations : [];
  const inactiveCount = stations.filter((s) => s.active === false).length;

  function startCreate() {
    setEditingCode(null);
    setForm(EMPTY);
    setFormError("");
    setNotice("");
    setActionError("");
  }

  function startEdit(station) {
    setEditingCode(station.code);
    setForm({ code: station.code, name: station.name, city: station.city });
    setFormError("");
    setNotice("");
    setActionError("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const code = form.code.trim().toUpperCase();
    const name = form.name.trim();
    const city = form.city.trim();

    if (!/^[A-Z0-9]{2,10}$/.test(code)) {
      setFormError("Code must be 2–10 letters/digits, e.g. DHK.");
      return;
    }
    if (!name) return setFormError("Name is required.");
    if (!city) return setFormError("City is required.");

    setBusy(true);
    setFormError("");
    setNotice("");
    try {
      if (editingCode) {
        await api(`/admin/stations/${encodeURIComponent(editingCode)}`, {
          method: "PATCH",
          body: { code, name, city },
        });
        // Reset first — startCreate() clears the notice we set after it.
        startCreate();
        setNotice(`Station ${editingCode} updated.`);
      } else {
        await api("/admin/stations", {
          method: "POST",
          body: { code, name, city },
        });
        startCreate();
        setNotice(`Station ${code} created.`);
      }
      await reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function askDelete(station) {
    setDialogError("");
    setPendingAction({ kind: "delete", station });
  }

  // Reactivating is benign — no dialog; deactivate/delete go through the
  // shared ConfirmDialog so 409s (in use) surface inline and can be retried
  // without losing the context.
  function askDeactivate(station) {
    setDialogError("");
    setPendingAction({ kind: "deactivate", station });
  }

  async function activate(station) {
    setActionError("");
    setNotice("");
    try {
      await api(`/admin/stations/${encodeURIComponent(station.code)}`, {
        method: "PATCH",
        body: { active: true },
      });
      setNotice(`Station ${station.code} reactivated.`);
      await reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  async function confirmAction() {
    if (!pendingAction || actionBusy) return;
    const { kind, station } = pendingAction;
    setActionBusy(true);
    setDialogError("");
    try {
      if (kind === "delete") {
        await api(`/admin/stations/${encodeURIComponent(station.code)}`, {
          method: "DELETE",
        });
      } else {
        await api(`/admin/stations/${encodeURIComponent(station.code)}`, {
          method: "PATCH",
          body: { active: false },
        });
      }
      setPendingAction(null);
      setNotice(
        kind === "delete"
          ? `Station ${station.code} deleted.`
          : `Station ${station.code} deactivated.`,
      );
      if (kind === "delete" && editingCode === station.code) startCreate();
      await reload();
    } catch (err) {
      // 409 (in use) stays in the dialog, surfaced verbatim.
      setDialogError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  const columns = [
    { key: "code", label: "Code", className: "font-mono font-semibold" },
    { key: "name", label: "Name" },
    { key: "city", label: "City" },
    {
      key: "active",
      label: "Status",
      render: (station) => (
        <Badge
          className={`px-1.5 py-0.5 text-[11px] ${
            station.active === false
              ? "border-transparent bg-slate-500 text-white"
              : "border-transparent bg-emerald-600 text-white"
          }`}
        >
          {station.active === false ? "Inactive" : "Active"}
        </Badge>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (station) => (
        <div className="flex flex-wrap justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={() => startEdit(station)}
          >
            Edit
          </Button>
          {station.active === false ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => activate(station)}
            >
              Reactivate
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => askDeactivate(station)}
            >
              Deactivate
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive h-7 px-2"
            onClick={() => askDelete(station)}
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
          <h1 className="text-2xl font-bold tracking-tight">Stations</h1>
          <p className="text-muted-foreground text-sm">
            {loading
              ? "Loading…"
              : `${stations.length} station${stations.length === 1 ? "" : "s"} in the system${
                  inactiveCount > 0 ? ` · ${inactiveCount} inactive` : ""
                }`}
          </p>
        </div>
        {editingCode && (
          <Button variant="outline" size="sm" onClick={startCreate}>
            <Plus size={16} aria-hidden="true" />
            New station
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

      <FormPanel
        title={editingCode ? `Edit station ${editingCode}` : "Add station"}
        onSubmit={submit}
        busy={busy}
        error={formError}
        submitLabel={editingCode ? "Save changes" : "Add station"}
        onCancel={editingCode ? startCreate : undefined}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Code" htmlFor="st-code">
            <Input
              id="st-code"
              className="font-mono uppercase"
              value={form.code}
              placeholder="DHK"
              maxLength={10}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </Field>
          <Field label="Name" htmlFor="st-name">
            <Input
              id="st-name"
              value={form.name}
              placeholder="Dhaka"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="City" htmlFor="st-city">
            <Input
              id="st-city"
              value={form.city}
              placeholder="Dhaka"
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
          </Field>
        </div>
      </FormPanel>

      <section className="vstack">
        <h2 className="text-muted-foreground text-sm font-semibold tracking-wide uppercase">
          All stations
        </h2>
        {listError && (
          <Alert variant="error">
            <CircleAlert aria-hidden="true" />
            {listError}
          </Alert>
        )}
        <Table
          columns={columns}
          rows={stations}
          rowKey={(station) => station.code}
          loading={loading}
          loadingLabel="Loading stations…"
          empty="No stations yet — add one above."
        />
      </section>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.kind === "delete" ? "Delete" : "Deactivate"} station ${pendingAction.station.code}?`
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
                ? `Delete station ${pendingAction.station.name} (${pendingAction.station.code}) permanently? This fails while any route, trip or booking still references it — deactivate it instead.`
                : `Deactivate station ${pendingAction.station.name} (${pendingAction.station.code})? It will stop appearing in search and the booking form; existing trips and bookings are kept.`}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
