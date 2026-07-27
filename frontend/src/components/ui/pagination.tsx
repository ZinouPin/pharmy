import { ArrowLeft, ArrowRight } from "lucide-react";

import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

export interface PaginationProps {
  /** Zero-based offset into the collection (used to derive the current page). */
  offset: number;
  pageSize: number;
  /** Total count, if known, to render "of N" and disable the next button. */
  total?: number | null;
  /** When total is unknown, set this to disable the next button at the end. */
  hasNext?: boolean;
  onPrev: () => void;
  onNext: () => void;
  className?: string;
}

/**
 * Pagination (Phase 9.5, B2). Standardizes the prev/next + range summary that
 * was re-implemented on every admin table page. Works with both known-total
 * (passes `total`) and cursor/has-more models (passes `hasNext`).
 */
export function Pagination({
  offset,
  pageSize,
  total,
  hasNext,
  onPrev,
  onNext,
  className,
}: PaginationProps) {
  const page = Math.floor(offset / pageSize) + 1;
  const from = offset + 1;
  const toKnown = total != null ? Math.min(offset + pageSize, total) : null;
  const toHasNext = hasNext ? offset + pageSize : null;
  const to = toKnown ?? toHasNext;
  const atStart = offset === 0;
  const atEnd =
    total != null ? offset + pageSize >= total : hasNext === false ? true : false;
  const { t } = useI18n();

  return (
    <div
      className={cn("flex items-center justify-between gap-4", className)}
      aria-label={t("common.pagination")}
    >
      <span className="text-xs text-muted-foreground">
        {total != null
          ? t("common.pageOfTotal", { page: String(page), from: String(from), to: String(to), total: String(total) })
          : to != null
            ? t("common.pageOf", { page: String(page), from: String(from), to: String(to) })
            : t("common.pageSimple", { page: String(page) })}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={atStart}
          onClick={onPrev}
          aria-label={t("common.previousPage")}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t("common.prev")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={atEnd}
          onClick={onNext}
          aria-label={t("common.nextPage")}
        >
          {t("common.next")}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
