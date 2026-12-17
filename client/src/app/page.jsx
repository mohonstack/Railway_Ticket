"use client";

import { useState } from "react";
import {
  Armchair,
  BadgeCheck,
  Clock3,
  CreditCard,
  Info,
  MapPin,
  Search,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Ticket,
  Undo2,
  Wallet,
} from "lucide-react";

import Accordion from "@/components/ui/Accordion";
import Hero3DScene from "@/components/home/Hero3DScene";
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
    tag: "Auto seat assignment",
    cardClass: "border-emerald-200/80 bg-gradient-to-br from-white to-emerald-50/60",
    iconClass: "from-emerald-600 to-teal-600 shadow-emerald-600/25",
    tagClass: "bg-emerald-100 text-emerald-900",
  },
  {
    icon: Undo2,
    title: "Clear refund rules",
    body: "Cancel anytime: 90% back over 48 hours, 50% over 12 hours, 0% after that.",
    tag: "90% · 50% · 0% tiers",
    cardClass: "border-amber-200/80 bg-gradient-to-br from-white to-amber-50/60",
    iconClass: "from-amber-500 to-orange-500 shadow-amber-500/25",
    tagClass: "bg-amber-100 text-amber-900",
  },
  {
    icon: SearchCheck,
    title: "Find any booking",
    body: "Look up a booking with just your PNR and phone number — no account required.",
    tag: "PNR + Phone lookup",
    cardClass: "border-rose-200/80 bg-gradient-to-br from-white to-rose-50/60",
    iconClass: "from-secondary to-pink-600 shadow-rose-500/25",
    tagClass: "bg-rose-100 text-rose-900",
  },
];

const HERO_HIGHLIGHTS = [
  { label: "Instant PNR & e-ticket", dot: "bg-emerald-300" },
  { label: "1–4 passengers", dot: "bg-sky-300" },
  { label: "90% / 50% tiered refunds", dot: "bg-amber-300" },
  { label: "Guest booking ready", dot: "bg-rose-300" },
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
    <div className="vstack gap-8">
      {/* 1 & 2 — Colorful Hero + Integrated Search Widget */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#004d38] via-primary to-accent p-5 text-white shadow-xl shadow-emerald-950/15 sm:p-8 lg:p-10">
        {/* Decorative ambient glows & stylized rail motif */}
        <div
          className="pointer-events-none absolute -top-24 -right-20 h-72 w-72 rounded-full bg-secondary/30 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-24 -left-20 h-72 w-72 rounded-full bg-amber-300/20 blur-3xl"
          aria-hidden="true"
        />
        <svg
          className="pointer-events-none absolute inset-x-0 top-0 h-full w-full opacity-10"
          viewBox="0 0 1200 400"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M-40 310 C 260 220, 520 350, 860 190 S 1140 120, 1260 140"
            stroke="white"
            strokeWidth="3"
            strokeDasharray="10 10"
          />
          <circle cx="240" cy="273" r="6" fill="white" />
          <circle cx="620" cy="264" r="6" fill="white" />
          <circle cx="960" cy="154" r="6" fill="#fde047" />
        </svg>

        <div className="relative z-10 grid items-center gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:gap-8">
          <div className="text-center lg:text-left">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3.5 py-1 text-xs font-semibold tracking-wide text-white backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full bg-secondary ring-2 ring-white/50" />
              Demo project · simulated Bangladesh rail data
            </span>

            <h1 className="mx-auto mt-4 max-w-3xl text-[28px] font-extrabold leading-9 tracking-tight text-white sm:text-4xl sm:leading-11 lg:mx-0">
              Travel Bangladesh by train,{" "}
              <span className="bg-gradient-to-r from-amber-200 via-yellow-200 to-rose-200 bg-clip-text text-transparent">
                the easy way
              </span>
            </h1>

            <p className="mx-auto mt-3 max-w-2xl text-sm text-emerald-50/90 sm:text-base lg:mx-0">
              Search schedules, compare classes and fares, book up to four
              passengers and get a printable e-ticket in minutes.
            </p>

            <div className="mt-5 flex flex-wrap justify-center gap-2 lg:justify-start">
              {HERO_HIGHLIGHTS.map((item) => (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium text-white/95 backdrop-blur-xs"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} aria-hidden="true" />
                  {item.label}
                </span>
              ))}
            </div>
          </div>

          <Hero3DScene />
        </div>

        {/* 2 — Search widget */}
        <div
          id="search-widget"
          aria-label="Search trains"
          className="relative z-10 mt-6 scroll-mt-24 sm:mt-8"
        >
          <SearchWidget values={values} onChange={setValues} />
        </div>
      </section>

      {/* 3 — Popular routes */}
      <section aria-labelledby="popular-heading" className="vstack scroll-mt-24">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-accent text-white shadow-xs">
              <MapPin size={17} aria-hidden="true" />
            </span>
            <h2 id="popular-heading" className="section-title">
              Popular routes
            </h2>
          </div>
          <p className="hint">
            Times and fares are indicative — results show server-confirmed values.
          </p>
        </div>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {POPULAR_ROUTES.map((route, index) => (
            <RouteCard
              key={`${route.from}-${route.to}`}
              route={route}
              index={index}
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
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-xs">
            <Sparkles size={17} aria-hidden="true" />
          </span>
          <h2 id="how-heading" className="section-title">
            How it works
          </h2>
        </div>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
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
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-secondary to-rose-600 text-white shadow-xs">
            <ShieldCheck size={17} aria-hidden="true" />
          </span>
          <h2 id="why-heading" className="section-title">
            Why RailSathi
          </h2>
        </div>
        <div className="grid gap-3.5 md:grid-cols-3">
          {WHY.map((item) => (
            <div
              key={item.title}
              className={`panel panel-pad flex gap-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${item.cardClass}`}
            >
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${item.iconClass}`}
              >
                <item.icon size={20} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <span
                  className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${item.tagClass}`}
                >
                  {item.tag}
                </span>
                <h3 className="mt-1.5 font-bold text-base-content">{item.title}</h3>
                <p className="muted mt-1 text-sm leading-relaxed">{item.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 6 — Policy strip */}
      <section
        id="policies"
        aria-labelledby="policies-heading"
        className="vstack scroll-mt-24 rounded-2xl border border-primary/15 bg-gradient-to-br from-emerald-50/50 via-white to-sky-50/50 p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-xs">
              <Info size={17} aria-hidden="true" />
            </span>
            <h2 id="policies-heading" className="section-title">
              Good to know
            </h2>
          </div>
          <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-medium text-primary shadow-2xs">
            <Clock3 size={14} aria-hidden="true" />
            Every rule below is enforced by the server.
          </p>
        </div>
        <Accordion items={POLICIES} />
        <div className="flex flex-wrap gap-2 pt-1">
          <p className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-900">
            <BadgeCheck size={14} className="text-primary" aria-hidden="true" />
            Fares, timetables and seat counts on this site are simulated.
          </p>
          <p className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs font-medium text-sky-900">
            <CreditCard size={14} className="text-sky-700" aria-hidden="true" />
            Payments are simulated too — no real money is ever involved.
          </p>
        </div>
      </section>
    </div>
  );
}
