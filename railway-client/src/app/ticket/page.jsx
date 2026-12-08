import { Suspense } from "react";
import TicketClient from "./TicketClient";

export const metadata = { title: "E-ticket" };

export default function TicketPage() {
  return (
    <Suspense
      fallback={<p className="py-10 text-center muted">Loading ticket…</p>}
    >
      <TicketClient />
    </Suspense>
  );
}
