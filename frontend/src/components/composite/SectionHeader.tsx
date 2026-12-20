import { type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Optional right-aligned actions (buttons, links). */
  actions?: ReactNode;
  /** Render as h3 (default) or override the heading level. */
  as?: "h2" | "h3" | "h4";
  className?: string;
}

/**
 * SectionHeader (Phase 9.5, B3) — sub-section title + description + actions.
 *
 * Replaces the repeated `<div className="flex items-center justify-between">`
 * + `<h2 className="text-base font-semibold">` block found on most dashboard
 * and list surfaces. Use inside a <Card> or a page section.
 */
export function SectionHeader({
  title,
  description,
  actions,
  as: Heading = "h3",
  className,
}: SectionHeaderProps) {
  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div className="flex flex-col gap-1">
        <Heading className="text-base font-semibold leading-tight tracking-tight text-foreground">
          {title}
        </Heading>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
