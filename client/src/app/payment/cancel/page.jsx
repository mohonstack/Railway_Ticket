import { Suspense } from "react";
import PaymentResultClient from "../result/PaymentResultClient";

export const metadata = { title: "Payment cancelled" };

/** SSLCommerz `cancel` callback landing → 303. Booking + seat hold untouched. */
export default function PaymentCancelPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading payment result…</p>}
    >
      <PaymentResultClient fixedStatus="cancelled" />
    </Suspense>
  );
}
