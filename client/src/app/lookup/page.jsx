"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { q } from "@/lib/api";

export default function LookupPage() {
  const router = useRouter();
  const [pnr, setPnr] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");

  function submit(event) {
    event.preventDefault();
    const cleanPnr = pnr.trim().toUpperCase();
    if (!cleanPnr) {
      setError("Enter your PNR (e.g. RTB-A1B2C3).");
      return;
    }
    if (!/^\d{10,15}$/.test(phone.trim())) {
      setError("Enter the phone number used when booking.");
      return;
    }
    setError("");
    router.push(`/ticket?pnr=${q(cleanPnr)}&phone=${q(phone.trim())}`);
  }

  return (
    <div className="mx-auto max-w-md vstack">
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">Find your booking</h1>
        <p className="muted mt-1 text-sm">
          Enter your PNR and the phone number used at booking.
        </p>
      </div>

      <form onSubmit={submit} className="panel panel-tight vstack">
        <div>
          <label className="field-label" htmlFor="pnr">
            PNR
          </label>
          <input
            id="pnr"
            className="input-box font-mono"
            value={pnr}
            placeholder="RTB-A1B2C3"
            onChange={(e) => setPnr(e.target.value)}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="lookup-phone">
            Phone
          </label>
          <input
            id="lookup-phone"
            className="input-box"
            type="tel"
            inputMode="numeric"
            value={phone}
            placeholder="01712345678"
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>

        {error && (
          <div className="alert alert-error py-2 text-sm" role="alert">
            {error}
          </div>
        )}

        <button type="submit" className="btn btn-primary">
          Show ticket
        </button>

        <p className="hint text-center">
          Logged in? Your bookings are listed in the{" "}
          <Link href="/dashboard" className="link link-primary">
            Dashboard
          </Link>
          .
        </p>
      </form>
    </div>
  );
}
