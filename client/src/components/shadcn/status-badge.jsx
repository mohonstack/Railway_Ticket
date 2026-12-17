import { badgeLabel } from "@/lib/format";
import { Badge } from "./badge";
import { cn } from "@/lib/utils";

/**
 * Status pill with the SAME API as the shared DaisyUI `StatusBadge`
 * (`status`, `size`), rendered as a shadcn Badge. Colours follow the
 * dashboard's status palette (emerald booked, amber pending, slate
 * cancelled/expired, sky refunded); unknown statuses fall back to a
 * neutral chip with a title-cased label.
 */
const COLORS = {
  // bookings + payments
  BOOKED: "border-transparent bg-emerald-600 text-white",
  PAID: "border-transparent bg-emerald-600 text-white",
  PENDING_PAYMENT: "border-transparent bg-amber-500 text-white",
  PENDING: "border-transparent bg-amber-500 text-white",
  FAILED: "border-transparent bg-rose-600 text-white",
  REFUNDED: "border-transparent bg-sky-600 text-white",
  CANCELLED: "border-transparent bg-slate-500 text-white",
  EXPIRED: "border-transparent bg-slate-300 text-slate-700",
  // trips
  SCHEDULED: "border-transparent bg-sky-600 text-white",
  DELAYED: "border-transparent bg-amber-500 text-white",
};

const LABELS = {
  SCHEDULED: "Scheduled",
  DELAYED: "Delayed",
};

export default function StatusBadge({ status, size = "sm" }) {
  if (!status) return null;
  return (
    <Badge
      className={cn(
        size === "sm" && "px-1.5 py-0.5 text-[11px]",
        COLORS[status] || "border-transparent bg-slate-200 text-slate-700",
      )}
    >
      {LABELS[status] || badgeLabel(status)}
    </Badge>
  );
}
