import { Suspense } from "react";
import BookClient from "./BookClient";

export const metadata = { title: "Passenger details" };

export default function BookPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading booking form…</p>}
    >
      <BookClient />
    </Suspense>
  );
}
