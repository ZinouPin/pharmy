import { type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  /** Optional back link node (e.g. a Link). */
  back?: ReactNode;
  /** Optional right-aligned actions. */
  actions?: ReactNode;
  className?: string;
}

/** Consistent page header with title, optional back link + actions. */
export function PageHeader({ title, description, back, actions, className }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <div className="flex flex-col gap-1">
        {back ? <div className="mb-0.5">{back}</div> : null}
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  );
}
