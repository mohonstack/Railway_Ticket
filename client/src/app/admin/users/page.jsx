"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { api } from "@/lib/api";
import { useFetch, useSession } from "@/lib/hooks";
import Alert from "@/components/shadcn/banner";
import ConfirmDialog from "@/components/shadcn/confirm-dialog";
import Table from "@/components/shadcn/data-table";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { dateTimeLabel } from "@/lib/format";

// Read-only list plus role/access toggles. The server refuses to change
// your own account (self-lockout would strand the panel), so those
// buttons are disabled here as well — the API check is the real one.
export default function AdminUsersPage() {
  const me = useSession();
  const {
    data,
    loading,
    error,
    reload,
  } = useFetch("/admin/users");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(null); // { user, body, verb }
  const [patchBusy, setPatchBusy] = useState(false);
  const [patchError, setPatchError] = useState("");

  const users = Array.isArray(data?.users) ? data.users : [];

  function askPatch(user, body, verb) {
    setNotice("");
    setPatchError("");
    setPending({ user, body, verb });
  }

  async function confirmPatch() {
    if (!pending || patchBusy) return;
    const { user, body, verb } = pending;
    setPatchBusy(true);
    setPatchError("");
    try {
      await api(`/admin/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body,
      });
      setPending(null);
      setNotice(`${user.name}: ${verb.toLowerCase()} applied.`);
      await reload();
    } catch (err) {
      // 400 (self-lockout / bad value) stays in the dialog, verbatim.
      setPatchError(err.message);
    } finally {
      setPatchBusy(false);
    }
  }

  const columns = [
    {
      key: "name",
      label: "Name",
      className: "font-medium",
      render: (user) => (
        <>
          {user.name}
          {me?.id != null && String(me.id) === String(user.id) && (
            <span className="text-muted-foreground"> (you)</span>
          )}
        </>
      ),
    },
    { key: "email", label: "Email", className: "font-mono text-xs" },
    { key: "phone", label: "Phone", className: "text-xs", render: (u) => u.phone || "—" },
    {
      key: "role",
      label: "Role",
      render: (user) => (
        <Badge
          variant={user.role === "admin" ? "default" : "outline"}
          className="px-1.5 py-0.5 text-[11px]"
        >
          {user.role}
        </Badge>
      ),
    },
    {
      key: "active",
      label: "Status",
      render: (user) => (
        <Badge
          className={
            user.active
              ? "border-transparent bg-emerald-600 px-1.5 py-0.5 text-[11px] text-white"
              : "border-transparent bg-slate-500 px-1.5 py-0.5 text-[11px] text-white"
          }
        >
          {user.active ? "Active" : "Disabled"}
        </Badge>
      ),
    },
    {
      key: "createdAt",
      label: "Joined",
      className: "text-muted-foreground",
      render: (user) => dateTimeLabel(user.createdAt),
    },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      render: (user) => {
        const isSelf = me?.id != null && String(me.id) === String(user.id);
        const selfTitle =
          "You cannot change your own role or access.";
        return (
          <div className="flex flex-wrap justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              disabled={isSelf}
              title={isSelf ? selfTitle : undefined}
              onClick={() =>
                askPatch(
                  user,
                  { role: user.role === "admin" ? "user" : "admin" },
                  user.role === "admin"
                    ? "Demote to user"
                    : "Promote to admin",
                )
              }
            >
              {user.role === "admin" ? "Demote" : "Promote"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`h-7 px-2 ${
                user.active ? "text-destructive hover:text-destructive" : ""
              }`}
              disabled={isSelf}
              title={isSelf ? selfTitle : undefined}
              onClick={() =>
                askPatch(
                  user,
                  { active: !user.active },
                  user.active ? "Disable account" : "Enable account",
                )
              }
            >
              {user.active ? "Disable" : "Enable"}
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Users</h1>
          <p className="text-muted-foreground text-sm">
            {loading
              ? "Loading…"
              : `${users.length} account${users.length === 1 ? "" : "s"}`}
          </p>
        </div>
      </header>

      {notice && (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert variant="error">
          <CircleAlert aria-hidden="true" />
          {error}
        </Alert>
      )}

      <section className="vstack">
        <h2 className="text-muted-foreground text-sm font-semibold tracking-wide uppercase">
          All accounts
        </h2>
        <Table
          columns={columns}
          rows={users}
          rowKey={(user) => user.id}
          loading={loading}
          loadingLabel="Loading users…"
          empty="No accounts yet."
        />
      </section>

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending ? `${pending.verb}?` : "Apply change?"}
        confirmLabel="Apply"
        danger={Boolean(pending?.body?.active === false)}
        busy={patchBusy}
        onConfirm={confirmPatch}
        onCancel={() => setPending(null)}
      >
        {patchError ? (
          <p className="text-destructive">{patchError}</p>
        ) : pending ? (
          <p>
            {pending.verb} for {pending.user.name} ({pending.user.email})?
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
