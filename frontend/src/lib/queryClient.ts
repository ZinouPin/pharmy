/**
 * TanStack Query client (F1.7).
 *
 * Defaults chosen for a data-heavy marketplace:
 *  - No global retry on auth errors (handled by the axios interceptor).
 *  - Moderate staleTime so lists don't hammer the API on every mount.
 *  - refetchOnWindowFocus ON (notifications/feed should be fresh).
 */
import { QueryClient } from "@tanstack/react-query";

import { HttpError } from "@/api/client";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Retry transient errors, but never auth/forbidden ones.
        retry: (failureCount, error) => {
          if (error instanceof HttpError) {
            const { status } = error;
            // 4xx (except 408/429) are not retryable.
            if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
              return false;
            }
          }
          return failureCount < 2;
        },
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
      mutations: {
        // Mutations are not retried automatically; the UI decides.
        retry: false,
      },
    },
  });
}
