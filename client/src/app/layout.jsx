import "./globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

export const metadata = {
  title: {
    default: "RailSathi — Railway Ticket Booking (Demo)",
    template: "%s | RailSathi",
  },
  description:
    "Demo railway ticket booking for Bangladesh — search trains, book seats and get an e-ticket. Simulated timetable, fare and inventory data.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-base-200 text-base-content">
        {/* Skip link — the first focusable element on the page (UI-UX §6.1). */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:border focus:border-primary focus:bg-base-100 focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
        >
          Skip to content
        </a>
        <Navbar />
        <main id="main" className="shell flex-1">
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
