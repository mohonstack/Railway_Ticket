import { redirect } from "next/navigation";

/**
 * `/account` now redirects to the dashboard — one signed-in home for
 * bookings, stats, and profile (kept so old links keep working).
 */
export default function AccountPage() {
  redirect("/dashboard");
}
