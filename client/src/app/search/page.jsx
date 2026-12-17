import { Suspense } from "react";

import Accordion from "@/components/ui/Accordion";
import PageHeader from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import SearchFormClient from "./SearchFormClient";

export const metadata = { title: "Search trains" };

const HELP = [
  {
    title: "When do bookings close?",
    body: (
      <>
        Bookings close <strong>2 hours</strong> before the scheduled departure.
        Trains leaving sooner still appear in the results, marked as
        non-bookable.
      </>
    ),
  },
  {
    title: "How many passengers can I book?",
    body: (
      <>
        Up to <strong>4 passengers</strong> per booking, all travelling in the
        same class. Booking for more? Make a second booking — seats are assigned
        automatically in each.
      </>
    ),
  },
  {
    title: "Do I need an account?",
    body: (
      <>
        No. Guests book with a <strong>phone number</strong>, and the PNR +
        phone pair is enough to find or cancel the booking later. Signing in
        just pre-fills your details.
      </>
    ),
  },
];

function Fallback() {
  return (
    <div aria-busy="true" className="space-y-4">
      <span className="sr-only">Loading search form…</span>
      <div className="panel panel-tight space-y-4">
        <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_1fr_1fr_auto]">
          <Skeleton className="h-16" />
          <Skeleton className="h-16 w-10" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16 w-36" />
        </div>
        <Skeleton className="h-5 w-64" />
      </div>
    </div>
  );
}

/**
 * Dedicated search page (UI-UX §4.2). The header and FAQ are static and
 * render on the server; only the form sits behind Suspense because it reads
 * `useSearchParams` for deep links (`/search?from=…&to=…&date=…`).
 */
export default function SearchPage() {
  return (
    <div className="vstack">
      <PageHeader
        title="Search trains"
        subtitle="Choose your stations, travel date and passenger count. Results show every train on that route for the selected date."
      />

      <Suspense fallback={<Fallback />}>
        <SearchFormClient />
      </Suspense>

      <section aria-labelledby="help-heading" className="vstack">
        <h2 id="help-heading" className="section-title">
          Help
        </h2>
        <Accordion items={HELP} />
      </section>
    </div>
  );
}
