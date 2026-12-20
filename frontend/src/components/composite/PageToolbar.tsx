import { type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface PageToolbarProps {
  children: ReactNode;
  /** Stretch the toolbar across the full width (default) or auto-size. */
  className?: string;
}

/**
 * PageToolbar (Phase 9.5, B3) — a top-of-page action row.
 *
 * For the cluster of actions that sit under a page header (refresh, export,
 * bulk-select, period select). Distinct from FilterBar (which is the search +
 * filters card): this is a flat horizontal action strip.
 */
export function PageToolbar({ children, className }: PageToolbarProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card p-3 shadow-sm",
        className,
      )}
    >
      {children}
    </div>
  );
}
