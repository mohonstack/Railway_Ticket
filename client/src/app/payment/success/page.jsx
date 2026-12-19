import { Suspense } from "react";
import PaymentResultClient from "../result/PaymentResultClient";

export const metadata = { title: "Payment successful" };

/**
 * Verified payment success landing (SSLCommerz `success` callback → 303).
 * Renders the shared outcome client pinned to `paid`; success is still only
 * shown after the server reports BOOKED + PAID for the PNR in the URL.
 */
export default function PaymentSuccessPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Confirming your payment…</p>}
    >
      <PaymentResultClient fixedStatus="paid" />
    </Suspense>
  );
}
