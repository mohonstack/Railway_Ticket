const STEP_THEMES = [
  {
    card: "border-emerald-200/80 bg-gradient-to-br from-white to-emerald-50/70",
    icon: "from-emerald-600 to-teal-600 shadow-emerald-600/25",
    pill: "bg-emerald-100 text-emerald-900",
    num: "text-emerald-200/80",
  },
  {
    card: "border-sky-200/80 bg-gradient-to-br from-white to-sky-50/70",
    icon: "from-sky-500 to-blue-600 shadow-sky-600/25",
    pill: "bg-sky-100 text-sky-900",
    num: "text-sky-200/80",
  },
  {
    card: "border-amber-200/80 bg-gradient-to-br from-white to-amber-50/70",
    icon: "from-amber-500 to-orange-500 shadow-amber-500/25",
    pill: "bg-amber-100 text-amber-900",
    num: "text-amber-200/80",
  },
  {
    card: "border-rose-200/80 bg-gradient-to-br from-white to-rose-50/70",
    icon: "from-secondary to-pink-600 shadow-rose-500/25",
    pill: "bg-rose-100 text-rose-900",
    num: "text-rose-200/80",
  },
];

/** Numbered "How it works" tile (UI-UX §4.1 §4). */
export default function StepCard({ step, icon: Icon, title, body }) {
  const theme = STEP_THEMES[(Number(step) - 1) % STEP_THEMES.length] || STEP_THEMES[0];

  return (
    <div
      className={`panel panel-pad relative flex flex-col gap-2.5 overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${theme.card}`}
    >
      <span
        className={`pointer-events-none absolute top-2 right-3 text-4xl font-black tracking-tighter select-none ${theme.num}`}
        aria-hidden="true"
      >
        0{step}
      </span>

      <div className="flex items-center gap-2.5">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${theme.icon}`}
        >
          <Icon size={20} aria-hidden="true" />
        </span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${theme.pill}`}>
          Step {step}
        </span>
      </div>

      <h3 className="mt-0.5 font-bold text-base-content">{title}</h3>
      <p className="muted text-sm leading-relaxed">{body}</p>
    </div>
  );
}
