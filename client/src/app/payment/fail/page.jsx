import { Suspense } from "react";
import PaymentResultClient from "../result/PaymentResultClient";

export const metadata = { title: "Payment failed" };

/** SSLCommerz `fail` callback landing → 303. Booking + seat hold untouched. */
export default function PaymentFailPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading payment result…</p>}
    >
      <PaymentResultClient fixedStatus="failed" />
    </Suspense>
  );
}
