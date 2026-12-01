import type { ReactNode } from "react";

/** Consistent top bar for every workspace page: eyebrow, title, subtitle, and right-aligned actions. */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="relative flex items-end justify-between gap-6 bg-obsidian/60 px-8 pb-5 pt-6 backdrop-blur-md">
      <span className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-sky-400/70 via-violet-400/40 to-transparent" />
      <div className="min-w-0">
        {eyebrow && <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-sky-300">{eyebrow}</p>}
        <h1 className="truncate text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-[13px] text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
