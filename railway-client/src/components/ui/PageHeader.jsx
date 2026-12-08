/** Page title block — exactly one `<h1>` per page (UI-UX §10). */
export default function PageHeader({ title, subtitle, actions }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle && (
          <p className="muted mt-1 max-w-2xl text-sm sm:text-base">{subtitle}</p>
        )}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}
