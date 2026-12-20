import { Fragment, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/cn";

export interface BreadcrumbItem {
  /** Label shown. */
  label: ReactNode;
  /** Optional link target; when absent the item renders as plain text (the
   *  last/current item is typically not a link). */
  to?: string;
}

export interface BreadcrumbProps {
  items: BreadcrumbItem[];
  className?: string;
  /** Render the items as links via a custom Link component (defaults to <a>). */
  renderItem?: (item: BreadcrumbItem, isLast: boolean) => ReactNode;
}

/**
 * Breadcrumb (Phase 9.5, B3) — navigation trail for detail pages.
 *
 * Uses an ordered <ol> with aria-current="page" on the last item for a11y.
 * Separators are decorative chevrons (aria-hidden). The consumer controls
 * linking (pass `renderItem` with react-router's <Link> to get client-side nav).
 */
export function Breadcrumb({ items, className, renderItem }: BreadcrumbProps) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className={cn("text-sm", className)}>
      <ol className="flex flex-wrap items-center gap-1 text-muted-foreground">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <Fragment key={index}>
              <li
                className={cn("flex items-center", isLast && "font-medium text-foreground")}
                aria-current={isLast ? "page" : undefined}
              >
                {renderItem ? renderItem(item, isLast) : (
                  item.to && !isLast ? (
                    <a href={item.to} className="transition-colors hover:text-foreground">
                      {item.label}
                    </a>
                  ) : (
                    <span>{item.label}</span>
                  )
                )}
              </li>
              {!isLast ? (
                <li aria-hidden className="flex items-center">
                  <ChevronRight className="h-3.5 w-3.5" />
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
