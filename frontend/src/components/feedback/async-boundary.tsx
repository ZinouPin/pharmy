import { type ComponentType, type ReactNode } from "react";
import type { LucideProps } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";

import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/spinner";
import { toHttpError } from "@/api/client";

export interface AsyncBoundaryProps<T> {
  query: UseQueryResult<T>;
  /** Render the loaded data. */
  children: (data: T) => ReactNode;
  /** Loading label override. */
  loadingLabel?: string;
  /** Shown when the query succeeds but yields an empty value. */
  emptyWhen?: (data: T) => boolean;
  emptyState?: ReactNode;
  /** Icon override for the error state. */
  errorIcon?: ComponentType<LucideProps>;
  /** Refetch on error retry. Defaults to the query's refetch. */
  onRetry?: () => void;
}

/**
 * AsyncBoundary (F1.10) — unifies the loading/error/empty/success rendering
 * for any TanStack Query. Use it to wrap list/detail screens:
 *
 *   <AsyncBoundary query={query} emptyWhen={(d) => d.length === 0}>
 *     {(data) => <List items={data} />}
 *   </AsyncBoundary>
 */
export function AsyncBoundary<T>({
  query,
  children,
  loadingLabel,
  emptyWhen,
  emptyState,
  errorIcon,
  onRetry,
}: AsyncBoundaryProps<T>) {
  if (query.isLoading) {
    return <LoadingState label={loadingLabel} />;
  }

  if (query.isError) {
    const httpError = toHttpError(query.error);
    return (
      <ErrorState
        icon={errorIcon}
        title={httpError.status === 404 ? "Not found" : undefined}
        description={httpError.message || "We couldn’t load this. Please try again."}
        requestId={httpError.requestId}
        action={onRetry || query.refetch ? (
          <button
            type="button"
            onClick={() => void (onRetry ?? query.refetch)()}
            className="text-sm font-medium text-primary hover:underline"
          >
            Try again
          </button>
        ) : undefined}
      />
    );
  }

  // After loading and error guards, data is defined (TS still types it as
  // T | undefined, so narrow once here for both branches below).
  const data = query.data as T;

  if (emptyWhen?.(data) && emptyState) {
    return <>{emptyState}</>;
  }

  return <>{children(data)}</>;
}
