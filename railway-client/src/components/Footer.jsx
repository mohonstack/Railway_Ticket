import Link from "next/link";

/**
 * Passenger footer (UI-UX §3.1 §7): disclaimer first, then the standing
 * links. The disclaimer is mandatory on every public page — it states that
 * all data is simulated and that RailSathi is not affiliated with
 * Bangladesh Railway.
 */
export default function Footer() {
  return (
    <footer className="no-print border-t border-base-300 bg-base-100">
      <div className="shell flex flex-col gap-4 py-6 text-sm">
        <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-5 gap-y-2">
          <Link href="/#how-it-works" className="link-hover link">
            How it works
          </Link>
          <Link href="/#policies" className="link-hover link">
            Cancellation policy
          </Link>
          <Link href="/lookup" className="link-hover link">
            Find a booking
          </Link>
          <Link href="/search" className="link-hover link">
            Search trains
          </Link>
          <Link href="/login" className="link-hover link">
            Sign in
          </Link>
        </nav>

        <div className="text-center text-xs">
          <p>
            <span className="font-semibold text-primary">RailSathi</span> —
            railway ticket booking demo for Bangladesh.
          </p>
          <p className="muted mt-1">
            RailSathi is a portfolio project using simulated train, fare, and
            seat data. Not affiliated with Bangladesh Railway. No real payments,
            NID or SMS involved.
          </p>
          <p className="muted mt-1">© {new Date().getFullYear()} RailSathi</p>
        </div>
      </div>
    </footer>
  );
}
