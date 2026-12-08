"use client";

import { useState } from "react";
import {
  Armchair,
  BadgeCheck,
  Clock3,
  CreditCard,
  Search,
  SearchCheck,
  Ticket,
  Undo2,
  Wallet,
} from "lucide-react";

import Accordion from "@/components/ui/Accordion";
import RouteCard from "@/components/home/RouteCard";
import StepCard from "@/components/home/StepCard";
import SearchWidget from "@/components/search/SearchWidget";
import { dhakaDayString, POPULAR_ROUTES } from "@/lib/search";

const HOW_IT_WORKS = [
  {
    icon: Search,
    title: "Search trains",
    body: "Enter your stations, date and passenger count to see every train running on that route.",
  },
  {
    icon: Armchair,
    title: "Choose a class",
    body: "Compare fares and seat counts across classes, then pick one for all your passengers.",
  },
  {
    icon: Wallet,
    title: "Pay (simulated)",
    body: "Review the summary and pay through a simulated gateway — nothing is ever charged.",
  },
  {
    icon: Ticket,
    title: "Travel with your e-ticket",
    body: "Get a PNR instantly, print the e-ticket, and cancel any time with a tiered refund.",
  },
];

const WHY = [
  {
    icon: Ticket,
    title: "Instant e-ticket",
    body: "Your PNR and printable e-ticket are ready the moment the booking is confirmed.",
  },
  {
    icon: Undo2,
    title: "Clear refund rules",
    body: "Cancel anytime: 90% back over 48 hours, 50% over 12 hours, 0% after that.",
  },
  {
    icon: SearchCheck,
    title: "Find any booking",
    body: "Look up a booking with just your PNR and phone number — no account required.",
  },
];

const POLICIES = [
  {
    title: "Cancellation & refund tiers",
    body: (
      <>
        More than 48 hours before departure → <strong>90% refund</strong>. More
        than 12 hours before → <strong>50% refund</strong>. 12 hours or less →{" "}
        <strong>0% refund</strong>. The refund is calculated from the scheduled
        departure time, and the amount shown before you confirm is an estimate
        until the server confirms it.
      </>
    ),
  },
  {
    title: "Booking window & cutoff",
    body: (
      <>
        Book today up to 30 days ahead. Bookings close <strong>2 hours</strong>{" "}
        before departure. Up to <strong>4 passengers</strong> per booking, all
        travelling in the same class. Your seats are held for 15 minutes while
        you pay.
      </>
    ),
  },
  {
    title: "Guest booking explained",
    body: (
      <>
        No account needed. Your <strong>phone number + PNR</strong> is the proof
        of ownership — use it to find, print or cancel the booking later. No SMS
        or email is ever sent.
      </>
    ),
  },
];

export default function HomePage() {
  const [values, setValues] = useState({
    from: "",
    to: "",
    date: dhakaDayString(0),
    pax: 1,
  });

  function prefillRoute(route) {
    setValues((prev) => ({ ...prev, from: route.from, to: route.to }));
    document
      .getElementById("search-widget")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  return (
    <div className="vstack">
      {/* 1 — Hero */}
      <section className="pt-2 text-center sm:pt-6">
        <span className="badge badge-secondary badge-outline mb-4">
          Demo project · simulated data
        </span>
        <h1 className="mx-auto max-w-3xl text-[28px] font-bold leading-8 tracking-tight sm:text-4xl sm:leading-10">
          Travel Bangladesh by train,{" "}
          <span className="text-primary">the easy way</span>
        </h1>
        <p className="muted mx-auto mt-3 max-w-2xl text-sm sm:text-base">
          Search schedules, compare classes and fares, book up to four
          passengers and get a printable e-ticket in minutes.
        </p>
      </section>

      {/* 2 — Search widget */}
      <section id="search-widget" aria-label="Search trains" className="scroll-mt-24">
        <SearchWidget values={values} onChange={setValues} />
      </section>

      {/* 3 — Popular routes */}
      <section aria-labelledby="popular-heading" className="vstack scroll-mt-24">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="popular-heading" className="section-title">
            Popular routes
          </h2>
          <p className="hint">
            Times and fares are indicative — results show server-confirmed values.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {POPULAR_ROUTES.map((route) => (
            <RouteCard
              key={`${route.from}-${route.to}`}
              route={route}
              onSelect={prefillRoute}
            />
          ))}
        </div>
      </section>

      {/* 4 — How it works */}
      <section
        id="how-it-works"
        aria-labelledby="how-heading"
        className="vstack scroll-mt-24"
      >
        <h2 id="how-heading" className="section-title">
          How it works
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {HOW_IT_WORKS.map((item, index) => (
            <StepCard
              key={item.title}
              step={index + 1}
              icon={item.icon}
              title={item.title}
              body={item.body}
            />
          ))}
        </div>
      </section>

      {/* 5 — Why RailSathi */}
      <section aria-labelledby="why-heading" className="vstack scroll-mt-24">
        <h2 id="why-heading" className="section-title">
          Why RailSathi
        </h2>
        <div className="grid gap-3 md:grid-cols-3">
          {WHY.map((item) => (
            <div key={item.title} className="panel panel-pad flex gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <item.icon size={20} aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-semibold">{item.title}</h3>
                <p className="muted mt-1 text-sm">{item.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 6 — Policy strip */}
      <section
        id="policies"
        aria-labelledby="policies-heading"
        className="vstack scroll-mt-24"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="policies-heading" className="section-title">
            Good to know
          </h2>
          <p className="muted flex items-center gap-1.5 text-xs">
            <Clock3 size={14} aria-hidden="true" />
            Every rule below is enforced by the server.
          </p>
        </div>
        <Accordion items={POLICIES} />
        <p className="hint flex items-center gap-1.5">
          <BadgeCheck size={14} aria-hidden="true" />
          Fares, timetables and seat counts on this site are simulated.
        </p>
        <p className="hint flex items-center gap-1.5">
          <CreditCard size={14} aria-hidden="true" />
          Payments are simulated too — no real money is ever involved.
        </p>
      </section>
    </div>
  );
}
