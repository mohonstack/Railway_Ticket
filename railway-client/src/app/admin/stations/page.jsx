"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import Alert from "@/components/ui/Alert";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Field from "@/components/ui/Field";
import FormPanel from "@/components/ui/FormPanel";
import Table from "@/components/ui/Table";

const EMPTY = { code: "", name: "", city: "" };

export default function AdminStationsPage() {
  const [form, setForm] = useState(EMPTY);
  const [editingCode, setEditingCode] = useState(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const {
    data,
    loading,
    error: listError,
    reload,
  } = useFetch("/stations");
  const stations = Array.isArray(data?.stations) ? data.stations : [];

  function startCreate() {
    setEditingCode(null);
    setForm(EMPTY);
    setFormError("");
    setNotice("");
  }

  function startEdit(station) {
    setEditingCode(station.code);
    setForm({ code: station.code, name: station.name, city: station.city });
    setFormError("");
    setNotice("");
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
    setDeleteError("");
    setPendingDelete(station);
  }

  async function confirmDelete() {
    if (!pendingDelete || deleteBusy) return;
    const station = pendingDelete;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api(`/admin/stations/${encodeURIComponent(station.code)}`, {
        method: "DELETE",
      });
      setPendingDelete(null);
      if (editingCode === station.code) startCreate();
      setNotice(`Station ${station.code} deleted.`);
      await reload();
    } catch (err) {
      // 409 (in use) stays in the dialog, surfaced verbatim.
      setDeleteError(err.message);
    } finally {
      setDeleteBusy(false);
    }
  }

  const columns = [
    { key: "code", label: "Code", className: "font-mono font-semibold" },
    { key: "name", label: "Name" },
    { key: "city", label: "City" },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (station) => (
        <div className="flex justify-end gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => startEdit(station)}
          >
            Edit
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs text-error"
            onClick={() => askDelete(station)}
          >
            Delete
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Stations</h1>
          <p className="muted text-sm">
            {stations.length} station{stations.length === 1 ? "" : "s"} in the
            system
          </p>
        </div>
        {editingCode && (
          <button type="button" className="btn btn-sm btn-outline" onClick={startCreate}>
            + New station
          </button>
        )}
      </header>

      {notice && (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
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
            <input
              id="st-code"
              className="input-box font-mono uppercase"
              value={form.code}
              placeholder="DHK"
              maxLength={10}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </Field>
          <Field label="Name" htmlFor="st-name">
            <input
              id="st-name"
              className="input-box"
              value={form.name}
              placeholder="Dhaka"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="City" htmlFor="st-city">
            <input
              id="st-city"
              className="input-box"
              value={form.city}
              placeholder="Dhaka"
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
          </Field>
        </div>
      </FormPanel>

      <section className="vstack">
        <h2 className="section-title">All stations</h2>
        {listError && <Alert variant="error">{listError}</Alert>}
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
        open={Boolean(pendingDelete)}
        title={
          pendingDelete
            ? `Delete station ${pendingDelete.name} (${pendingDelete.code})?`
            : "Delete station?"
        }
        confirmLabel="Delete"
        danger
        busy={deleteBusy}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      >
        {deleteError ? (
          <p className="text-error">{deleteError}</p>
        ) : (
          <p>
            The station is removed permanently. This fails while any train or
            route still uses it.
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
