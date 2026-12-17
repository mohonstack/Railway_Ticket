"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Inbox,
  LayoutDashboard,
  LogOut,
  Plus,
  Wallet,
} from "lucide-react";

import { api, clearSession, getToken, signOut } from "@/lib/api";
import { useFetch, useSession } from "@/lib/hooks";
import { badgeLabel, canCancel, dayString, money, refundAmountOf, shortDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/shadcn/alert";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadcn/dialog";
import { Separator } from "@/components/shadcn/separator";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";

/**
 * Passenger dashboard (shadcn/ui): profile, derived booking stats, and the
 * full booking history with status filter, e-ticket links, and cancel.
 * Presentation only — fares, refunds, and eligibility are decided by the
 * server; every message from the API is shown verbatim.
 */

const STATUS_BADGE = {
  BOOKED: "border-transparent bg-emerald-600 text-white",
  PENDING_PAYMENT: "border-transparent bg-amber-500 text-white",
  REFUNDED: "border-transparent bg-sky-600 text-white",
  CANCELLED: "border-transparent bg-slate-500 text-white",
  EXPIRED: "border-transparent bg-slate-300 text-slate-700",
};

const FILTERS = ["ALL", "BOOKED", "PENDING_PAYMENT", "REFUNDED", "CANCELLED", "EXPIRED"];

function StatusBadge({ status }) {
  return (
    <Badge className={cn("font-medium", STATUS_BADGE[status] || "border-transparent bg-slate-200 text-slate-700")}>
      {badgeLabel(status)}
    </Badge>
  );
}

function StatCard({ label, value, hint, icon: Icon, loading }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-muted-foreground text-sm font-medium">
          {label}
        </CardTitle>
        <Icon size={16} className="text-primary" aria-hidden="true" />
      </CardHeader>
      <CardContent className="px-4">
        {loading ? (
          <Skeleton className="h-7 w-16" />
        ) : (
          <div className="text-2xl font-bold tracking-tight">{value}</div>
        )}
        {hint && !loading && (
          <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>
        )}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const user = useSession();
  const { data, loading, error, status, reload } = useFetch("/me/bookings");
  const bookings = Array.isArray(data?.bookings) ? data.bookings : [];

  const [filter, setFilter] = useState("ALL");
  const [cancelPnr, setCancelPnr] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [notice, setNotice] = useState(null);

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

  // --- derived stats (client-side presentation of server data) -------------
  const today = dayString(0);
  const upcoming = bookings.filter((b) => b.status === "BOOKED" && b.date >= today).length;
  const completed = bookings.filter((b) => b.status === "BOOKED" && b.date < today).length;
  const awaiting = bookings.filter((b) => b.status === "PENDING_PAYMENT").length;
  const refunds = bookings.reduce(
    (sum, b) => sum + (typeof b.refundAmount === "number" ? b.refundAmount : 0),
    0,
  );

  const counts = bookings.reduce((acc, b) => {
    acc[b.status] = (acc[b.status] || 0) + 1;
    return acc;
  }, {});

  const visible =
    filter === "ALL" ? bookings : bookings.filter((b) => b.status === filter);

  function handleSignOut() {
    signOut();
    router.push("/");
    router.refresh();
  }

  async function confirmCancel() {
    if (!cancelPnr || cancelBusy) return;
    setCancelBusy(true);
    setCancelError("");
    try {
      const res = await api(`/bookings/${cancelPnr}/cancel`, {
        method: "POST",
        body: {},
      });
      setNotice({
        pnr: cancelPnr,
        refund: refundAmountOf(res),
        status: res.booking?.status,
      });
      setCancelPnr(null);
      reload();
    } catch (err) {
      setCancelError(err.message);
    } finally {
      setCancelBusy(false);
    }
  }

  const initial =
    user?.name?.trim()?.charAt(0)?.toUpperCase() || "R";

  return (
    <div className="vstack">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <LayoutDashboard size={22} className="text-primary" aria-hidden="true" />
            Dashboard
          </h1>
          <p className="muted text-sm">
            {user ? `Welcome back, ${user.name}.` : "Your trips, tickets and account."}
          </p>
        </div>
        <Button asChild>
          <Link href="/">
            <Plus size={16} aria-hidden="true" />
            Book a new trip
          </Link>
        </Button>
      </header>

      {notice && (
        <Alert>
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>Booking {notice.pnr} cancelled</AlertTitle>
          <AlertDescription>
            {notice.refund > 0
              ? `Refund of ${money(notice.refund)} recorded (${notice.status}).`
              : `No refund applies at this close to departure (${notice.status}).`}
          </AlertDescription>
        </Alert>
      )}

      {error && status !== 401 && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Could not load your bookings</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* --- stats ------------------------------------------------------- */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Upcoming trips"
          value={upcoming}
          hint="Booked and still ahead"
          icon={CalendarDays}
          loading={loading}
        />
        <StatCard
          label="Awaiting payment"
          value={awaiting}
          hint="Seats held for 15 minutes"
          icon={Clock3}
          loading={loading}
        />
        <StatCard
          label="Completed trips"
          value={completed}
          hint="Already travelled"
          icon={CheckCircle2}
          loading={loading}
        />
        <StatCard
          label="Refunds received"
          value={money(refunds)}
          hint="Across cancelled bookings"
          icon={Wallet}
          loading={loading}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* --- bookings ------------------------------------------------- */}
        <div className="lg:col-span-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
              <div>
                <CardTitle>My bookings</CardTitle>
                <CardDescription>
                  Newest first — open a row for the printable e-ticket.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="px-4">
              <div className="mb-3 flex flex-wrap gap-2">
                {FILTERS.map((f) => {
                  const count = f === "ALL" ? bookings.length : counts[f] || 0;
                  if (f !== "ALL" && count === 0) return null;
                  return (
                    <Button
                      key={f}
                      type="button"
                      size="sm"
                      variant={filter === f ? "default" : "outline"}
                      aria-pressed={filter === f}
                      onClick={() => setFilter(f)}
                      className="h-8"
                    >
                      {f === "ALL" ? "All" : badgeLabel(f)}
                      <span className="opacity-70">({count})</span>
                    </Button>
                  );
                })}
              </div>

              {loading ? (
                <div className="grid gap-2">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ) : visible.length === 0 ? (
                <div className="text-muted-foreground rounded-lg border border-dashed py-10 text-center">
                  <Inbox size={26} className="mx-auto mb-2" aria-hidden="true" />
                  <p className="text-sm font-medium">
                    {bookings.length === 0
                      ? "No bookings yet"
                      : `No ${badgeLabel(filter).toLowerCase()} bookings`}
                  </p>
                  {bookings.length === 0 && (
                    <p className="mt-1 text-sm">
                      When you book a train, your tickets show up here.
                    </p>
                  )}
                  <Button asChild className="mt-4" variant="outline">
                    <Link href="/search">Search trains</Link>
                  </Button>
                </div>
              ) : (
                <Table className="min-w-[640px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>PNR</TableHead>
                      <TableHead>Train</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Class</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Fare</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((b) => (
                      <TableRow key={b.pnr}>
                        <TableCell className="font-mono font-semibold text-primary">
                          {b.pnr}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{b.trainName || "—"}</div>
                          {b.trainNumber && (
                            <div className="text-muted-foreground text-xs">
                              Train {b.trainNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {shortDate(b.date)}
                        </TableCell>
                        <TableCell>{b.classCode}</TableCell>
                        <TableCell>
                          <StatusBadge status={b.status} />
                          {typeof b.refundAmount === "number" && b.refundAmount > 0 && (
                            <div className="text-signal-ok mt-1 text-xs">
                              Refund {money(b.refundAmount)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {money(b.totalFare)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1.5">
                            <Button asChild size="sm" variant="outline" className="h-8">
                              <Link href={`/ticket?pnr=${encodeURIComponent(b.pnr)}`}>
                                Ticket
                              </Link>
                            </Button>
                            {canCancel(b.status) && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 border border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => {
                                  setCancelError("");
                                  setCancelPnr(b.pnr);
                                }}
                              >
                                Cancel
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        {/* --- profile --------------------------------------------------- */}
        <div>
          <Card>
            <CardHeader>
              <CardTitle>Profile</CardTitle>
              <CardDescription>Your RailSathi account</CardDescription>
            </CardHeader>
            <CardContent className="px-4">
              <div className="flex items-center gap-3">
                <Avatar className="size-12">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-semibold">
                    {initial}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {user?.name || "…"}
                  </p>
                  <p className="text-muted-foreground truncate text-sm">
                    {user?.email}
                  </p>
                </div>
                <Badge
                  variant={user?.role === "admin" ? "secondary" : "outline"}
                  className="ml-auto shrink-0"
                >
                  {user?.role === "admin" ? "Admin" : "Passenger"}
                </Badge>
              </div>

              <Separator className="my-4" />

              <dl className="grid gap-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Phone</dt>
                  <dd className="font-medium">{user?.phone || "Not added"}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Account</dt>
                  <dd className="font-medium">
                    {user?.active === false ? "Disabled" : "Active"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Bookings</dt>
                  <dd className="font-medium">{bookings.length}</dd>
                </div>
              </dl>

              <div className="mt-4 grid gap-2">
                <Button asChild variant="outline">
                  <Link href="/lookup">Find a booking by PNR</Link>
                </Button>
                <Button type="button" variant="ghost" onClick={handleSignOut}>
                  <LogOut size={16} aria-hidden="true" />
                  Sign out
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* --- cancel confirmation ------------------------------------------ */}
      <Dialog
        open={Boolean(cancelPnr)}
        onOpenChange={(open) => {
          if (!open) {
            setCancelPnr(null);
            setCancelError("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel booking {cancelPnr}?</DialogTitle>
            <DialogDescription>
              The refund depends on how close you are to departure: 90% more
              than 48h before, 50% more than 12h before, and 0% after that.
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>

          {cancelError && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{cancelError}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={cancelBusy}
              onClick={() => {
                setCancelPnr(null);
                setCancelError("");
              }}
            >
              Keep booking
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={cancelBusy}
              onClick={confirmCancel}
            >
              {cancelBusy ? "Cancelling…" : "Cancel booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
