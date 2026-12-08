"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { clearSession, getToken } from "@/lib/api";
import { useFetch, useSession } from "@/lib/hooks";
import StatusBadge from "@/components/StatusBadge";
import { money, shortDate } from "@/lib/format";

export default function AccountPage() {
  const router = useRouter();
  const user = useSession();
  const { data, loading, error, status } = useFetch("/me/bookings");
  const bookings = Array.isArray(data?.bookings) ? data.bookings : [];

  // Login required — browser-only check after mount (no state updates).
  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  // Token expired / invalid → clear and re-login.
  useEffect(() => {
    if (status === 401) {
      clearSession();
      router.replace("/login");
    }
  }, [status, router]);

  if (loading) {
    return <p className="py-10 text-center muted">Loading your bookings…</p>;
  }

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My bookings</h1>
          {user && <p className="muted text-sm">Signed in as {user.email}</p>}
        </div>
        <Link href="/" className="btn btn-sm btn-primary">
          Book a new trip
        </Link>
      </header>

      {error && status !== 401 && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {!error && bookings.length === 0 && (
        <div className="panel panel-pad text-center">
          <h2 className="section-title">No bookings yet</h2>
          <p className="muted mt-2 text-sm">
            When you book a train, your tickets show up here.
          </p>
          <Link href="/" className="btn btn-primary mt-4">
            Search trains
          </Link>
        </div>
      )}

      {bookings.map((b) => (
        <Link
          key={b.pnr}
          href={`/ticket?pnr=${b.pnr}`}
          className="panel panel-tight block transition-colors hover:border-primary"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono font-bold text-primary">{b.pnr}</div>
              <div className="font-medium">{b.trainName}</div>
              <div className="muted text-sm">
                {shortDate(b.date)} · {b.classCode}
              </div>
            </div>
            <div className="text-right">
              <StatusBadge status={b.status} />
              <div className="mt-1 font-semibold">{money(b.totalFare)}</div>
              {typeof b.refundAmount === "number" && b.refundAmount > 0 && (
                <div className="hint text-signal-ok">
                  Refund {money(b.refundAmount)}
                </div>
              )}
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
