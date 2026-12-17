"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Search,
  SearchCheck,
  ShieldCheck,
  TrainFront,
  UserPlus,
  X,
} from "lucide-react";

import { signOut } from "@/lib/api";
import { useSession } from "@/lib/hooks";

const LINKS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/search", label: "Search", icon: Search },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/lookup", label: "Find a booking", icon: SearchCheck },
];

/**
 * Passenger chrome (UI-UX §3.1): sticky top bar, desktop links inline, and a
 * focus-trapped drawer below 768 px. Auth state comes from localStorage via
 * `useSession` (an external store), so the server render always paints the
 * signed-out shell and the client corrects it after hydration.
 */
export default function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const user = useSession();
  const isAdmin = user?.role === "admin";

  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);

  // Drawer lifecycle: trap Tab inside, close on Esc, restore focus to the
  // trigger, and stop the page behind from scrolling.
  useEffect(() => {
    if (!open) return undefined;

    function onKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = panel.querySelectorAll('a[href], button:not([disabled])');
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.querySelector("a, button")?.focus();

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  function closeDrawer() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function logout() {
    // Best-effort server-side revocation of the Better Auth session; the
    // local session is cleared synchronously either way.
    signOut();
    setOpen(false);
    router.push("/");
    router.refresh();
  }

  const isCurrent = (href) => pathname === href;
  const userInitial = user?.name?.trim()?.charAt(0)?.toUpperCase() || "R";

  return (
    <header className="no-print sticky top-0 z-40 border-b border-primary/15 bg-white/90 shadow-sm backdrop-blur-md">
      {/* Bangladesh green → teal → crimson brand accent strip */}
      <div
        className="h-1 w-full bg-gradient-to-r from-primary via-accent to-secondary"
        aria-hidden="true"
      />
      <nav className="shell flex items-center gap-3 py-2.5" aria-label="Main">
        <Link
          href="/"
          className="group flex items-center gap-2.5 rounded-xl pr-2 transition-opacity hover:opacity-95"
          onClick={() => setOpen(false)}
        >
          <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-accent text-white shadow-sm shadow-primary/25 transition-transform duration-200 group-hover:scale-105">
            <TrainFront size={19} aria-hidden="true" />
            <span
              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-secondary"
              aria-hidden="true"
            />
          </span>
          <span className="flex flex-col leading-none">
            <span className="text-lg font-extrabold tracking-tight text-primary">
              Rail<span className="text-secondary">Sathi</span>
            </span>
            <span className="text-[10px] font-medium tracking-wide text-muted">
              Bangladesh Rail Demo
            </span>
          </span>
        </Link>

        {/* Desktop links */}
        <div className="ml-2 hidden items-center gap-1 md:flex">
          {LINKS.map((link) => {
            const Icon = link.icon;
            const active = isCurrent(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-150 ${
                  active
                    ? "bg-primary/12 text-primary ring-1 ring-primary/25 shadow-2xs"
                    : "text-base-content/80 hover:bg-primary/8 hover:text-primary"
                }`}
              >
                <Icon
                  size={15}
                  className={active ? "text-primary" : "text-muted"}
                  aria-hidden="true"
                />
                {link.label}
              </Link>
            );
          })}
        </div>

        {/* Desktop auth area */}
        <div className="ml-auto hidden items-center gap-2 md:flex">
          {user ? (
            <>
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-emerald-50/70 py-1 pr-3 pl-1 text-sm">
                <span
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-primary to-accent text-xs font-bold text-white"
                  aria-hidden="true"
                >
                  {userInitial}
                </span>
                <span className="font-medium text-base-content">{user.name}</span>
              </span>
              {isAdmin && (
                <Link
                  href="/admin"
                  className={`btn btn-sm border-0 bg-gradient-to-r from-secondary to-rose-600 text-white shadow-xs hover:brightness-105 ${
                    pathname.startsWith("/admin") ? "ring-2 ring-secondary/40" : ""
                  }`}
                >
                  <ShieldCheck size={15} aria-hidden="true" />
                  Admin console
                </Link>
              )}
              <button
                type="button"
                onClick={logout}
                className="btn btn-sm btn-outline border-base-300 hover:border-error/50 hover:bg-error/10 hover:text-error"
              >
                <LogOut size={14} aria-hidden="true" />
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="btn btn-sm btn-outline border-primary/30 text-primary hover:border-primary hover:bg-primary/10"
              >
                <LogIn size={14} aria-hidden="true" />
                Sign in
              </Link>
              {/* Outlined/tinted, never solid primary — the page's own CTA owns
                  the single primary button (UI-UX §2.2), and both breakpoints match. */}
              <Link
                href="/register"
                className="btn btn-sm border border-primary/30 bg-gradient-to-r from-emerald-50 to-teal-50 text-primary hover:border-primary hover:from-primary hover:to-accent hover:text-white"
              >
                <UserPlus size={14} aria-hidden="true" />
                Create account
              </Link>
            </>
          )}
        </div>

        {/* Mobile trigger */}
        <button
          ref={triggerRef}
          type="button"
          className="btn btn-ghost btn-sm ml-auto rounded-lg text-primary hover:bg-primary/10 md:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen(true)}
        >
          <Menu size={20} aria-hidden="true" />
          <span className="sr-only">Open menu</span>
        </button>
      </nav>

      {/* Mobile drawer */}
      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-xs md:hidden"
            aria-hidden="true"
            onClick={closeDrawer}
          />
          <div
            id="mobile-nav"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col gap-1.5 overflow-y-auto border-l border-primary/15 bg-base-100 p-4 shadow-2xl md:hidden"
          >
            <div
              className="-mx-4 -mt-4 mb-3 h-1.5 bg-gradient-to-r from-primary via-accent to-secondary"
              aria-hidden="true"
            />
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-2 text-lg font-extrabold text-primary">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-accent text-white">
                  <TrainFront size={17} aria-hidden="true" />
                </span>
                <span>
                  Rail<span className="text-secondary">Sathi</span>
                </span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm rounded-lg"
                onClick={closeDrawer}
              >
                <X size={20} aria-hidden="true" />
                <span className="sr-only">Close menu</span>
              </button>
            </div>

            {LINKS.map((link) => {
              const Icon = link.icon;
              const active = isCurrent(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-primary/12 text-primary ring-1 ring-primary/25 font-semibold"
                      : "text-base-content/85 hover:bg-primary/8 hover:text-primary"
                  }`}
                  onClick={closeDrawer}
                >
                  <Icon
                    size={17}
                    className={active ? "text-primary" : "text-muted"}
                    aria-hidden="true"
                  />
                  {link.label}
                </Link>
              );
            })}

            <div className="mt-4 border-t border-base-300 pt-4">
              {user ? (
                <div className="vstack gap-2">
                  <div className="flex items-center gap-2.5 rounded-xl bg-emerald-50/80 px-3 py-2">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-primary to-accent text-sm font-bold text-white"
                      aria-hidden="true"
                    >
                      {userInitial}
                    </span>
                    <div className="min-w-0">
                      <p className="hint">Signed in as</p>
                      <p className="truncate text-sm font-semibold text-base-content">
                        {user.name}
                      </p>
                    </div>
                  </div>
                  {isAdmin && (
                    <Link
                      href="/admin"
                      className="btn border-0 bg-gradient-to-r from-secondary to-rose-600 text-white"
                      onClick={closeDrawer}
                    >
                      <ShieldCheck size={16} aria-hidden="true" />
                      Admin console
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={logout}
                    className="btn btn-outline border-base-300 hover:border-error/50 hover:bg-error/10 hover:text-error"
                  >
                    <LogOut size={16} aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              ) : (
                <div className="vstack gap-2">
                  <Link
                    href="/login"
                    className="btn btn-outline border-primary/30 text-primary hover:border-primary hover:bg-primary/10"
                    onClick={closeDrawer}
                  >
                    <LogIn size={16} aria-hidden="true" />
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    className="btn border border-primary/30 bg-gradient-to-r from-emerald-50 to-teal-50 text-primary hover:border-primary hover:from-primary hover:to-accent hover:text-white"
                    onClick={closeDrawer}
                  >
                    <UserPlus size={16} aria-hidden="true" />
                    Create account
                  </Link>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </header>
  );
}
