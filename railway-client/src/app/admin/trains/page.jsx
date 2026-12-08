"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import Alert from "@/components/ui/Alert";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Field from "@/components/ui/Field";
import FormPanel from "@/components/ui/FormPanel";
import Table from "@/components/ui/Table";
import { CLASS_OPTIONS, classDisplayName } from "@/lib/format";

// Trains are physical stock: number, name, type and the coach layout.
// Operating days and stops live on the route (see /admin/routes), so they
// are deliberately not part of this form.
const EMPTY_FORM = {
  number: "",
  name: "",
  type: "Express",
  classes: [{ classCode: "SHOVAN", coaches: "2", seatsPerCoach: "48" }],
};

function toForm(train) {
  return {
    number: train.number,
    name: train.name,
    type: train.type || "Express",
    classes:
      Array.isArray(train.classes) && train.classes.length > 0
        ? train.classes.map((c) => ({
            classCode: c.classCode,
            coaches: String(c.coaches),
            seatsPerCoach: String(c.seatsPerCoach),
          }))
        : [{ classCode: "SHOVAN", coaches: "2", seatsPerCoach: "48" }],
  };
}

export default function AdminTrainsPage() {
  const [mode, setMode] = useState("create");
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // { kind, train }
  const [actionBusy, setActionBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");

  const {
    data: trainsPayload,
    loading,
    error: trainsError,
    reload,
  } = useFetch("/admin/trains");

  const trains = Array.isArray(trainsPayload?.trains)
    ? trainsPayload.trains
    : [];

  function startCreate() {
    setMode("create");
    setForm(EMPTY_FORM);
    setFormError("");
    setNotice("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function startEdit(train) {
    setMode("edit");
    setForm(toForm(train));
    setFormError("");
    setNotice("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function setClassRow(index, patch) {
    setForm((prev) => ({
      ...prev,
      classes: prev.classes.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    }));
  }

  function validate() {
    if (!form.number.trim()) return "Train number is required.";
    if (!form.name.trim()) return "Train name is required.";
    if (form.classes.length === 0) return "Add at least one travel class.";
    const seen = new Set();
    for (let i = 0; i < form.classes.length; i += 1) {
      const c = form.classes[i];
      if (!CLASS_OPTIONS.includes(c.classCode))
        return `Class ${i + 1}: choose a valid class.`;
      if (seen.has(c.classCode))
        return `Class ${i + 1}: ${classDisplayName(c.classCode)} is already listed.`;
      seen.add(c.classCode);
      if (!(Number(c.coaches) >= 1)) return `Class ${i + 1}: coaches must be at least 1.`;
      if (!(Number(c.seatsPerCoach) >= 1))
        return `Class ${i + 1}: seats per coach must be at least 1.`;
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
      number: form.number.trim().toUpperCase(),
      name: form.name.trim(),
      type: form.type.trim() || "Express",
      classes: form.classes.map((c) => ({
        classCode: c.classCode,
        coaches: Number(c.coaches),
        seatsPerCoach: Number(c.seatsPerCoach),
      })),
    };

    setBusy(true);
    setFormError("");
    setNotice("");
    let message;
    try {
      if (mode === "edit") {
        await api(`/admin/trains/${encodeURIComponent(body.number)}`, {
          method: "PATCH",
          body,
        });
        message = `Train ${body.number} updated.`;
      } else {
        await api("/admin/trains", { method: "POST", body });
        message = `Train ${body.number} created.`;
      }
      // startCreate() clears the notice, so reset the form first.
      startCreate();
      setNotice(message);
      await reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function activate(train) {
    setActionError("");
    setNotice("");
    try {
      await api(`/admin/trains/${encodeURIComponent(train.number)}`, {
        method: "PATCH",
        body: { active: true },
      });
      setNotice(`Train ${train.number} reactivated.`);
      await reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  // Reactivating is benign — no dialog. Deactivate/delete go through the
  // shared ConfirmDialog so 409s (trips exist) surface inline and can be
  // retried without losing the context.
  function askDeactivate(train) {
    setDialogError("");
    setPendingAction({ kind: "deactivate", train });
  }

  function askDelete(train) {
    setDialogError("");
    setPendingAction({ kind: "delete", train });
  }

  async function confirmAction() {
    if (!pendingAction || actionBusy) return;
    const { kind, train } = pendingAction;
    setActionBusy(true);
    setDialogError("");
    try {
      if (kind === "delete") {
        await api(`/admin/trains/${encodeURIComponent(train.number)}`, {
          method: "DELETE",
        });
      } else {
        await api(`/admin/trains/${encodeURIComponent(train.number)}`, {
          method: "PATCH",
          body: { active: false },
        });
      }
      setPendingAction(null);
      setNotice(
        kind === "delete"
          ? `Train ${train.number} deleted.`
          : `Train ${train.number} deactivated.`,
      );
      if (kind === "delete" && mode === "edit" && form.number === train.number) {
        startCreate();
      }
      await reload();
    } catch (err) {
      // 409 (trips exist → deactivate instead) stays in the dialog, verbatim.
      setDialogError(err.message);
    } finally {
      setActionBusy(false);
    }
  }

  const columns = [
    { key: "number", label: "Number", className: "font-mono font-semibold" },
    {
      key: "name",
      label: "Name",
      render: (train) => (
        <>
          <div className="font-medium">{train.name}</div>
          <div className="hint">{train.type || "—"}</div>
        </>
      ),
    },
    {
      key: "classes",
      label: "Classes",
      className: "text-xs",
      render: (train) =>
        (train.classes || [])
          .map(
            (c) =>
              `${classDisplayName(c.classCode)} (${c.coaches}×${c.seatsPerCoach})`,
          )
          .join(", ") || "—",
    },
    {
      key: "active",
      label: "Status",
      render: (train) => (
        <span
          className={`badge badge-sm ${
            train.active === false ? "badge-neutral" : "badge-success"
          }`}
        >
          {train.active === false ? "Inactive" : "Active"}
        </span>
      ),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (train) => (
        <div className="flex flex-wrap justify-end gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => startEdit(train)}
          >
            Edit
          </button>
          {train.active === false ? (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => activate(train)}
            >
              Reactivate
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => askDeactivate(train)}
            >
              Deactivate
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-xs text-error"
            onClick={() => askDelete(train)}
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
          <h1 className="text-2xl font-bold tracking-tight">Trains</h1>
          <p className="muted text-sm">
            {loading
              ? "Loading…"
              : `${trains.length} train${trains.length === 1 ? "" : "s"} configured`}
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={startCreate}>
          + New train
        </button>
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
        title={mode === "edit" ? `Edit train ${form.number}` : "Create train"}
        onSubmit={submit}
        busy={busy}
        error={formError}
        submitLabel={mode === "edit" ? "Save changes" : "Create train"}
        onCancel={mode === "edit" ? startCreate : undefined}
      >
        <p className="hint">
          Timetable details (operating days and stops) are configured on the{" "}
          <a href="/admin/routes" className="link link-primary">
            Routes
          </a>{" "}
          page.
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Number" htmlFor="tr-number">
            <input
              id="tr-number"
              className="input-box font-mono"
              value={form.number}
              placeholder="1002"
              disabled={mode === "edit"}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
            />
          </Field>
          <Field label="Name" htmlFor="tr-name">
            <input
              id="tr-name"
              className="input-box"
              value={form.name}
              placeholder="Meghna Runner"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="Type" htmlFor="tr-type">
            <input
              id="tr-type"
              className="input-box"
              value={form.type}
              placeholder="Express"
              onChange={(e) => setForm({ ...form, type: e.target.value })}
            />
          </Field>
        </div>

        {/* classes */}
        <fieldset className="vstack rounded-xl border border-base-300 p-3">
          <legend className="px-1 text-sm font-semibold text-primary">
            Travel classes
          </legend>
          {form.classes.map((row, index) => (
            <div
              key={`class-${index}`}
              className="grid items-end gap-3 sm:grid-cols-[1.5fr_1fr_1fr_auto]"
            >
              <Field label="Class" htmlFor={`cls-${index}`}>
                <select
                  id={`cls-${index}`}
                  className="select-box"
                  value={row.classCode}
                  onChange={(e) => setClassRow(index, { classCode: e.target.value })}
                >
                  {CLASS_OPTIONS.map((code) => (
                    <option key={code} value={code}>
                      {classDisplayName(code)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Coaches" htmlFor={`coaches-${index}`}>
                <input
                  id={`coaches-${index}`}
                  className="input-box"
                  type="number"
                  min="1"
                  max="50"
                  value={row.coaches}
                  onChange={(e) => setClassRow(index, { coaches: e.target.value })}
                />
              </Field>
              <Field label="Seats / coach" htmlFor={`seats-${index}`}>
                <input
                  id={`seats-${index}`}
                  className="input-box"
                  type="number"
                  min="1"
                  max="200"
                  value={row.seatsPerCoach}
                  onChange={(e) =>
                    setClassRow(index, { seatsPerCoach: e.target.value })
                  }
                />
              </Field>
              <div className="pb-1">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-error"
                  disabled={form.classes.length <= 1}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      classes: prev.classes.filter((_, i) => i !== index),
                    }))
                  }
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
          <div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  classes: [
                    ...prev.classes,
                    { classCode: "SHOVAN", coaches: "1", seatsPerCoach: "48" },
                  ],
                }))
              }
            >
              + Add class
            </button>
          </div>
        </fieldset>

      </FormPanel>

      {/* ---------------- trains table ---------------- */}
      <section className="vstack">
        <h2 className="section-title">All trains</h2>
        {trainsError && <Alert variant="error">{trainsError}</Alert>}
        <Table
          columns={columns}
          rows={trains}
          rowKey={(train) => train.number}
          loading={loading}
          loadingLabel="Loading trains…"
          empty="No trains yet — create one with the form above."
        />
      </section>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.kind === "delete" ? "Delete" : "Deactivate"} train ${pendingAction.train.number}?`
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
            {dialogError && <p className="text-error">{dialogError}</p>}
            <p>
              {pendingAction.kind === "delete"
                ? `Delete train ${pendingAction.train.number} (${pendingAction.train.name}) permanently? This fails once the train has scheduled trips — deactivate it instead.`
                : `Deactivate train ${pendingAction.train.number} (${pendingAction.train.name})? It will stop appearing in search results; existing bookings are kept.`}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
