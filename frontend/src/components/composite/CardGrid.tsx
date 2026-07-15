import { type HTMLAttributes, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface CardGridProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Responsive column count. `auto` (default) = 1 col mobile, 2 sm, 3 lg.
   * Pass a tuple for a custom {min,max} or use the presets.
   */
  cols?: "auto" | "stats" | "pair";
  children: ReactNode;
}

const colsClasses = {
  // Default content grid.
  auto: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  // KPI/stat row: more columns on smaller screens.
  stats: "grid-cols-2 lg:grid-cols-4",
  // Two-up (detail split panels).
  pair: "grid-cols-1 lg:grid-cols-2",
} as const;

/**
 * CardGrid (Phase 9.5, B3) — responsive card grid wrapper with the standard
 * gap. Encodes the `grid grid-cols-… gap-4` boilerplate repeated across every
 * dashboard and list page so the column rhythm is consistent.
 */
export function CardGrid({ cols = "auto", className, children, ...props }: CardGridProps) {
  return (
    <div className={cn("grid gap-4", colsClasses[cols], className)} {...props}>
      {children}
    </div>
  );
}
