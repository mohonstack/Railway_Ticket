"use client";

import { useRef } from "react";
import { BadgeCheck, Sparkles, Ticket, TrainFront } from "lucide-react";

/**
 * Interactive CSS-3D railway showcase for the homepage hero.
 * Uses pointer-driven CSS custom properties (`--rx`, `--ry`) on the stage ref
 * so tilt parallax stays smooth at 60 fps without triggering React re-renders.
 */
export default function Hero3DScene() {
  const stageRef = useRef(null);

  function handlePointerMove(event) {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    const rx = (4 - py * 14).toFixed(2);
    const ry = (-6 + px * 18).toFixed(2);
    el.style.setProperty("--rx", `${rx}deg`);
    el.style.setProperty("--ry", `${ry}deg`);
  }

  function handlePointerLeave() {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--rx", "4deg");
    el.style.setProperty("--ry", "-6deg");
  }

  return (
    <div
      className="hero-perspective relative mx-auto flex h-[285px] w-full max-w-[430px] items-center justify-center select-none sm:h-[320px]"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-hidden="true"
    >
      <div
        ref={stageRef}
        className="hero-stage-3d relative flex h-full w-full items-center justify-center"
      >
        {/* 3D spinning orbital ring behind the card */}
        <div
          className="hero-orbit-3d pointer-events-none absolute h-64 w-64 rounded-full border-2 border-dashed border-amber-200/35 shadow-[0_0_40px_rgba(253,224,71,0.18)]"
        />

        {/* Secondary glowing 3D ring */}
        <div
          className="pointer-events-none absolute h-52 w-52 rounded-full border border-emerald-200/25"
          style={{ transform: "rotateX(68deg) rotateY(18deg) translateZ(-20px)" }}
        />

        {/* 3D Perspective Track + Express Train */}
        <div
          className="hero-preserve-3d pointer-events-none absolute inset-x-4 bottom-2 h-24"
          style={{ transform: "rotateX(56deg) rotateZ(-8deg) translateZ(-6px)" }}
        >
          {/* Glowing rail bed */}
          <div className="relative mx-auto h-10 w-full overflow-hidden rounded-full border border-white/25 bg-slate-950/35 shadow-lg backdrop-blur-xs">
            <div className="absolute inset-x-0 top-1.5 h-0.5 bg-gradient-to-r from-transparent via-amber-200/75 to-transparent" />
            <div className="hero-sleepers-3d absolute inset-x-0 top-2.5 h-5 opacity-75" />
            <div className="absolute inset-x-0 bottom-1.5 h-0.5 bg-gradient-to-r from-transparent via-emerald-200/75 to-transparent" />
          </div>

          {/* Animated stylized train gliding along the 3D track */}
          <div className="hero-train-3d absolute -top-2.5 left-6 flex items-center gap-1.5">
            {/* Coach 2 */}
            <div className="flex h-6 w-14 items-center justify-around rounded-md border border-white/40 bg-gradient-to-b from-emerald-500 to-emerald-700 px-1 shadow-md">
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
            </div>
            {/* Coach 1 */}
            <div className="flex h-6 w-14 items-center justify-around rounded-md border border-white/40 bg-gradient-to-b from-teal-500 to-emerald-800 px-1 shadow-md">
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
              <span className="h-2 w-2.5 rounded-xs bg-amber-200/90" />
            </div>
            {/* Locomotive */}
            <div className="relative flex h-7 w-16 items-center justify-between rounded-l-md rounded-r-2xl border border-white/50 bg-gradient-to-r from-secondary via-rose-500 to-amber-400 px-2 shadow-lg">
              <span className="h-2 w-3 rounded-xs bg-white/90" />
              <span className="h-2.5 w-3.5 rounded-r-full bg-amber-100 shadow-[0_0_12px_rgba(254,240,138,0.95)]" />
              {/* Headlight glow beam */}
              <span className="pointer-events-none absolute -right-10 h-6 w-12 rounded-r-full bg-gradient-to-r from-amber-200/60 to-transparent blur-[2px]" />
            </div>
          </div>
        </div>

        {/* 3D Floating E-Ticket Card */}
        <div className="hero-ticket-3d relative w-[270px] sm:w-[295px]">
          {/* Extruded 3D depth shadow plate behind ticket */}
          <div
            className="absolute inset-0 rounded-2xl border border-white/15 bg-emerald-950/60 shadow-2xl"
            style={{ transform: "translate3d(10px, 12px, -18px)" }}
          />

          {/* Ticket front face */}
          <div className="relative overflow-hidden rounded-2xl border border-white/30 bg-gradient-to-br from-slate-900/90 via-[#043b2c]/95 to-teal-950/95 p-4 text-left text-white shadow-2xl backdrop-blur-md">
            {/* Specular 3D sheen sweep */}
            <div
              className="hero-sheen-bar pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent"
            />
            {/* Top accent bar */}
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-amber-300 to-secondary" />

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-emerald-200 uppercase">
                <Ticket size={13} className="text-amber-300" />
                E-Ticket · Demo
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200 ring-1 ring-emerald-300/35">
                <BadgeCheck size={11} />
                BOOKED
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-xl font-black tracking-tight text-white">DHK</p>
                <p className="text-[11px] text-emerald-100/75">Dhaka · 06:30</p>
              </div>

              <div className="flex flex-1 flex-col items-center px-1">
                <span className="text-[10px] font-medium text-amber-200">6h 10m</span>
                <div className="mt-1 flex w-full items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  <span className="h-px flex-1 border-t border-dashed border-white/45" />
                  <TrainFront size={13} className="text-amber-300" />
                  <span className="h-px flex-1 border-t border-dashed border-white/45" />
                  <span className="h-1.5 w-1.5 rounded-full bg-secondary" />
                </div>
              </div>

              <div className="text-right">
                <p className="text-xl font-black tracking-tight text-white">CTG</p>
                <p className="text-[11px] text-emerald-100/75">Chattogram · 12:40</p>
              </div>
            </div>

            <div className="mt-3.5 flex items-center justify-between border-t border-dashed border-white/20 pt-2.5 text-[11px]">
              <div>
                <span className="block text-[10px] text-emerald-100/60">Assigned seat</span>
                <span className="font-semibold text-white">Coach KA · A12</span>
              </div>
              <div className="text-right">
                <span className="block text-[10px] text-emerald-100/60">PNR</span>
                <span className="font-mono font-bold tracking-wider text-amber-300">
                  RTB-DEMO
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Floating 3D Parallax Badge: Top-left */}
        <div className="hero-chip-3d absolute top-4 left-1 flex items-center gap-1.5 rounded-xl border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white shadow-lg backdrop-blur-md sm:left-2">
          <Sparkles size={13} className="text-amber-300" />
          Instant PNR
        </div>

        {/* Floating 3D Parallax Badge: Top-right */}
        <div className="hero-chip-3d-alt absolute top-8 right-1 rounded-xl border border-rose-200/35 bg-gradient-to-r from-secondary/90 to-rose-600/90 px-3 py-1.5 text-xs font-bold text-white shadow-lg sm:right-2">
          From ৳450
        </div>

        {/* Floating 3D Parallax Badge: Bottom-right */}
        <div className="hero-chip-3d absolute right-2 bottom-12 rounded-xl border border-amber-200/40 bg-amber-400/20 px-3 py-1.5 text-xs font-semibold text-amber-100 shadow-lg backdrop-blur-md sm:right-4">
          90% refund &gt; 48h
        </div>
      </div>
    </div>
  );
}
