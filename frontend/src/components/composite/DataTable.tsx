import { type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, type EmptyStateProps } from "@/components/ui/empty-state";
import { ErrorState, type ErrorStateProps } from "@/components/ui/error-state";
import { Pagination, type PaginationProps } from "@/components/ui/pagination";

export interface Column<T> {
  /** Header cell content. */
  header: ReactNode;
  /** Render a cell for a row. */
  cell: (row: T, index: number) => ReactNode;
  /** Optional className for the <th> (e.g. width: "w-8"). */
  headClassName?: string;
  /** Optional className for each <td> in this column. */
  cellClassName?: string;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  /** Stable key per row. */
  rowKey: (row: T, index: number) => string;
  /** Optional per-row className. */
  rowClassName?: (row: T, index: number) => string | undefined;
  /** Optional click handler per row. */
  onRowClick?: (row: T, index: number) => void;
  /** Number of skeleton rows while loading. */
  loading?: boolean;
  skeletonRows?: number;
  /** Render when rows is empty. */
  emptyState?: ReactNode;
  /** Pass through to <EmptyState> when no custom node is given. */
  emptyProps?: Partial<EmptyStateProps>;
  /** Render when error. */
  errorState?: ReactNode;
  errorProps?: Partial<ErrorStateProps>;
  /** Pagination controls (rendered under the table when provided). */
  pagination?: Omit<PaginationProps, "className">;
  /** Hide the wrapping Card (use when the table sits in its own surface). */
  bare?: boolean;
  /** Extra className on the scroll container. */
  className?: string;
  /** Caption for screen readers. */
  caption?: string;
}

/**
 * DataTable (Phase 9.5, B3) — declarative table with built-in states.
 *
 * The single biggest duplication-killer in the redesign. Every admin table
 * previously re-implemented: a Card wrapper → overflow-x-auto → <table> with
 * re-typed <th> classes → rows → a separate skeleton/empty/error branch → a
 * separate pagination row. DataTable encodes all of that once from a column
 * config. Responsive (horizontal scroll), accessible (caption, row scope), and
 * themable through the Table primitives.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowClassName,
  onRowClick,
  loading,
  skeletonRows = 6,
  emptyState,
  emptyProps,
  errorState,
  errorProps,
  pagination,
  bare = false,
  className,
  caption,
}: DataTableProps<T>) {
  const isEmpty = !loading && rows.length === 0;

  const tableContent = (
    <div className={cn("w-full overflow-x-auto", className)}>
      <Table>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((col, i) => (
              <TableHead key={i} className={col.headClassName}>
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading
            ? Array.from({ length: skeletonRows }).map((_, r) => (
                <TableRow key={`sk-${r}`} className="hover:bg-transparent">
                  {columns.map((_, c) => (
                    <TableCell key={c}>
                      <Skeleton className="h-4 w-full max-w-[120px]" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : rows.map((row, index) => (
                <TableRow
                  key={rowKey(row, index)}
                  className={cn(
                    onRowClick && "cursor-pointer",
                    rowClassName?.(row, index),
                  )}
                  onClick={onRowClick ? () => onRowClick(row, index) : undefined}
                >
                  {columns.map((col, c) => (
                    <TableCell key={c} className={col.cellClassName}>
                      {col.cell(row, index)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </div>
  );

  const body = errorProps?.description || errorState ? (
    <div className="p-6">{errorState ?? <ErrorState description="Something went wrong." {...errorProps} />}</div>
  ) : isEmpty ? (
    <div className="p-6">{emptyState ?? <EmptyState title="No results" {...emptyProps} />}</div>
  ) : (
    tableContent
  );

  const content = (
    <>
      {body}
      {pagination && !loading && !isEmpty ? (
        <div className="border-t border-border p-3">
          <Pagination {...pagination} />
        </div>
      ) : null}
    </>
  );

  if (bare) return content;
  return <Card className="overflow-hidden p-0">{content}</Card>;
}
