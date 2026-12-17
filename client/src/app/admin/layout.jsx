"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useSessionState } from "@/lib/hooks";
import { Button } from "@/components/shadcn/button";

const TABS = [
  { href: "/admin", label: "Dashboard", exact: true },
  { href: "/admin/trains", label: "Trains" },
  { href: "/admin/stations", label: "Stations" },
  { href: "/admin/routes", label: "Routes" },
  { href: "/admin/schedules", label: "Schedules" },
  { href: "/admin/bookings", label: "Bookings" },
  { href: "/admin/users", label: "Users" },
];

// Client-side guard: no token or role !== "admin" → /login.
// The API re-checks every admin request server-side as well.
export default function AdminLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, hydrated } = useSessionState();
  const allowed = hydrated && Boolean(user && user.role === "admin");

  // Wait for the session snapshot to be read before deciding, otherwise the
  // hydration render (where the snapshot is still empty) would bounce admins.
  useEffect(() => {
    if (hydrated && !allowed) router.replace("/login");
  }, [hydrated, allowed, router]);

  if (!allowed) {
    return (
      <p className="text-muted-foreground py-10 text-center">
        Checking admin access…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <aside className="no-print lg:w-52 lg:shrink-0">
        <nav className="flex gap-1.5 overflow-x-auto rounded-xl border bg-card p-2 shadow-sm lg:flex-col">
          <div className="text-muted-foreground hidden px-2 pt-1 pb-1 text-xs font-semibold tracking-wider uppercase lg:block">
            Admin panel
          </div>
          {TABS.map((tab) => {
            const active = tab.exact
              ? pathname === tab.href
              : pathname.startsWith(tab.href);
            return (
              <Button
                key={tab.href}
                asChild
                variant={active ? "default" : "ghost"}
                size="sm"
                className="justify-start"
              >
                <Link href={tab.href}>{tab.label}</Link>
              </Button>
            );
          })}
        </nav>
      </aside>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
