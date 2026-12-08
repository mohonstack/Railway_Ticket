"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, saveSession } from "@/lib/api";

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError("Enter your name.");
    if (!email.trim()) return setError("Enter your email address.");
    if (password.length < 6)
      return setError("Password must be at least 6 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    if (phone.trim() && !/^\d{10,15}$/.test(phone.trim()))
      return setError("Enter a valid phone number, or leave it empty.");

    setBusy(true);
    setError("");
    try {
      const body = {
        name: name.trim(),
        email: email.trim(),
        password,
      };
      if (phone.trim()) body.phone = phone.trim();
      const res = await api("/auth/register", {
        method: "POST",
        body,
        token: null,
      });
      saveSession(res.token, res.user);
      router.push(res.user?.role === "admin" ? "/admin" : "/");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md vstack">
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">Create an account</h1>
        <p className="muted mt-1 text-sm">
          Save your bookings and manage them in one place.
        </p>
      </div>

      <form onSubmit={submit} className="panel panel-tight vstack">
        <div>
          <label className="field-label" htmlFor="name">
            Full name
          </label>
          <input
            id="name"
            className="input-box"
            value={name}
            autoComplete="name"
            placeholder="Your name"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="reg-email">
            Email
          </label>
          <input
            id="reg-email"
            className="input-box"
            type="email"
            value={email}
            autoComplete="email"
            placeholder="you@example.com"
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label className="field-label" htmlFor="reg-phone">
            Phone (optional)
          </label>
          <input
            id="reg-phone"
            className="input-box"
            type="tel"
            inputMode="numeric"
            value={phone}
            placeholder="01712345678"
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="field-label" htmlFor="reg-password">
              Password
            </label>
            <input
              id="reg-password"
              className="input-box"
              type="password"
              value={password}
              autoComplete="new-password"
              placeholder="Min. 6 characters"
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="reg-confirm">
              Confirm password
            </label>
            <input
              id="reg-confirm"
              className="input-box"
              type="password"
              value={confirm}
              autoComplete="new-password"
              placeholder="Repeat password"
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>

        {error && (
          <div className="alert alert-error py-2 text-sm" role="alert">
            {error}
          </div>
        )}

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            "Create account"
          )}
        </button>

        <p className="hint text-center">
          Already registered?{" "}
          <Link href="/login" className="link link-primary">
            Log in
          </Link>
        </p>
      </form>
    </div>
  );
}
