import { type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export interface FilterBarProps {
  /** The filter controls (selects, date inputs, etc.). */
  children: ReactNode;
  /** Optional search field rendered at the top. */
  search?: ReactNode;
  /** Apply button label; rendered when onApply is provided. */
  applyLabel?: string;
  onApply?: () => void;
  /** Clear button label; rendered when hasFilters + onClear are provided. */
  clearLabel?: string;
  onClear?: () => void;
  hasFilters?: boolean;
  /** Apply on Enter when the search input is focused. */
  className?: string;
}

/**
 * FilterBar (Phase 9.5, B3) — the search + filters + apply/clear card.
 *
 * Extracts the filter scaffolding duplicated verbatim across the pharmacist
 * feed (`feed.tsx`) and every admin list page (`audit.tsx`, `users.tsx`,
 * `pharmacies.tsx`): a Card with a search row, a controls grid, and an
 * apply/clear action row. Pages pass their controls as children; the bar
 * handles the wrapper, spacing, and action buttons once.
 */
export function FilterBar({
  children,
  search,
  applyLabel = "Apply",
  onApply,
  clearLabel = "Clear",
  onClear,
  hasFilters,
  className,
}: FilterBarProps) {
  return (
    <Card className={cn("p-4", className)}>
      <div className="flex flex-col gap-3">
        {search ? <div className="flex flex-col gap-3">{search}</div> : null}
        {children ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {children}
          </div>
        ) : null}
        {(onApply || (hasFilters && onClear)) ? (
          <div className="flex flex-wrap gap-2">
            {onApply ? (
              <Button size="sm" onClick={onApply}>
                {applyLabel}
              </Button>
            ) : null}
            {hasFilters && onClear ? (
              <Button size="sm" variant="ghost" onClick={onClear}>
                {clearLabel}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
