import { type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface DashboardHeaderProps {
  /** Typically a greeting like "Hello, Amine". */
  title: ReactNode;
  description?: ReactNode;
  /** Optional right-aligned actions (primary CTA, refresh, period select). */
  actions?: ReactNode;
  className?: string;
}

/**
 * DashboardHeader (Phase 9.5, B3) — the large page-title block at the top of
 * dashboard surfaces. Distinct from <PageHeader> (which is a thin back/title/
 * actions row used on detail pages): this is bigger, greeting-style, and
 * anchors the dashboard's visual hierarchy.
 */
export function DashboardHeader({
  title,
  description,
  actions,
  className,
}: DashboardHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">{title}</h1>
        {description ? (
          <p className="text-base text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}
