import { Suspense } from "react";
import PaymentResultClient from "./PaymentResultClient";

export const metadata = { title: "Payment result" };

export default function PaymentResultPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading payment result…</p>}
    >
      <PaymentResultClient />
    </Suspense>
  );
}
