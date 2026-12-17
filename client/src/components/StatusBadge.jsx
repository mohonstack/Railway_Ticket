import { badgeClass, badgeLabel } from "@/lib/format";

export default function StatusBadge({ status, size = "sm" }) {
  if (!status) return null;
  return (
    <span className={`badge ${size === "sm" ? "badge-sm" : ""} ${badgeClass(status)}`}>
      {badgeLabel(status)}
    </span>
  );
}
