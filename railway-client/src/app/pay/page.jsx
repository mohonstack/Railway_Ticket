import { Suspense } from "react";
import PayClient from "./PayClient";

export const metadata = { title: "Payment (test)" };

export default function PayPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading payment…</p>}
    >
      <PayClient />
    </Suspense>
  );
}
