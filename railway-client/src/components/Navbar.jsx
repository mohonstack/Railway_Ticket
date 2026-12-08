"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X } from "lucide-react";

import { clearSession } from "@/lib/api";
import { useSession } from "@/lib/hooks";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/search", label: "Search" },
  { href: "/account", label: "My bookings" },
  { href: "/lookup", label: "Find a booking" },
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
    clearSession();
    setOpen(false);
    router.push("/");
    router.refresh();
  }

  const isCurrent = (href) => pathname === href;

  return (
    <header className="no-print sticky top-0 z-40 border-b border-base-300 bg-base-100/95 backdrop-blur">
      <nav className="shell flex items-center gap-4 py-3" aria-label="Main">
        <Link
          href="/"
          className="text-xl font-bold tracking-tight text-primary"
          onClick={() => setOpen(false)}
        >
          Rail<span className="text-secondary">Sathi</span>
        </Link>

        {/* Desktop links */}
        <div className="hidden items-center gap-1 md:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isCurrent(link.href) ? "page" : undefined}
              className={`btn btn-ghost btn-sm ${isCurrent(link.href) ? "btn-active" : ""}`}
            >
              {link.label}
            </Link>
          ))}
        </div>

        {/* Desktop auth area */}
        <div className="ml-auto hidden items-center gap-2 md:flex">
          {user ? (
            <>
              <span className="text-sm">
                Hi, <span className="font-medium">{user.name}</span>
              </span>
              {isAdmin && (
                <Link
                  href="/admin"
                  className={`btn btn-sm btn-secondary ${pathname.startsWith("/admin") ? "btn-active" : ""}`}
                >
                  Admin console
                </Link>
              )}
              <button type="button" onClick={logout} className="btn btn-sm btn-outline">
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="btn btn-sm btn-outline">
                Sign in
              </Link>
              {/* Outline, never primary — the page's own CTA owns the single
                  primary button (UI-UX §2.2), and both breakpoints match. */}
              <Link href="/register" className="btn btn-sm btn-outline">
                Create account
              </Link>
            </>
          )}
        </div>

        {/* Mobile trigger */}
        <button
          ref={triggerRef}
          type="button"
          className="btn btn-ghost btn-sm ml-auto md:hidden"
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
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            aria-hidden="true"
            onClick={closeDrawer}
          />
          <div
            id="mobile-nav"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto border-l border-base-300 bg-base-100 p-4 shadow-xl md:hidden"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-lg font-bold text-primary">
                Rail<span className="text-secondary">Sathi</span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={closeDrawer}
              >
                <X size={20} aria-hidden="true" />
                <span className="sr-only">Close menu</span>
              </button>
            </div>

            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isCurrent(link.href) ? "page" : undefined}
                className={`btn btn-ghost justify-start ${
                  isCurrent(link.href) ? "btn-active" : ""
                }`}
                onClick={closeDrawer}
              >
                {link.label}
              </Link>
            ))}

            <div className="mt-4 border-t border-base-300 pt-4">
              {user ? (
                <div className="vstack gap-2">
                  <p className="muted text-sm">
                    Signed in as <span className="font-medium text-base-content">{user.name}</span>
                  </p>
                  {isAdmin && (
                    <Link href="/admin" className="btn btn-secondary" onClick={closeDrawer}>
                      Admin console
                    </Link>
                  )}
                  <button type="button" onClick={logout} className="btn btn-outline">
                    Sign out
                  </button>
                </div>
              ) : (
                <div className="vstack gap-2">
                  <Link href="/login" className="btn btn-outline" onClick={closeDrawer}>
                    Sign in
                  </Link>
                  <Link href="/register" className="btn btn-outline" onClick={closeDrawer}>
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
