/** Numbered "How it works" tile (UI-UX §4.1 §4). */
export default function StepCard({ step, icon: Icon, title, body }) {
  return (
    <div className="panel panel-pad flex flex-col gap-2">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon size={20} aria-hidden="true" />
      </span>
      <p className="hint font-medium">Step {step}</p>
      <h3 className="font-semibold">{title}</h3>
      <p className="muted text-sm">{body}</p>
    </div>
  );
}
