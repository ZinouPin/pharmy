/**
 * Pharmacist-side React Query hooks (F4).
 *
 * Every query/mutation here targets a documented, approved-pharmacist endpoint.
 * The invalidation map keeps the feed, detail, history and analytics caches
 * fresh after a response is submitted:
 *
 *   respond → requests.pharmacistDetail + requests.search(feed) +
 *             responses.pharmacistHistory + analytics.pharmacist +
 *             responses.myResponse + notifications
 *
 * Privacy: the feed/detail come from GET /requests/search (privacy-safe
 * MedicationRequestPublicItem). History comes from GET /responses/history
 * (MedicationRequestRead, which carries identity) and is mapped through
 * toPharmacistHistoryItem BEFORE any component reads it.
 */
import { useMutation, useQuery, useQueryClient, useQueries } from "@tanstack/react-query";
import { toast } from "sonner";

import { analyticsApi, keys, requestsApi, responsesApi } from "@/api";
import { toHttpError } from "@/api/client";
import type { HttpError } from "@/api/client";
import { t } from "@/i18n";
import { bus } from "@/lib/crossTab";
import type {
  PharmacistAnalytics,
  PharmacyResponseRead,
  RequestStatus,
  RequestType,
  ResponseStatus,
} from "@/types/domain";
import { toPharmacistHistoryItem, toPharmacistRequestView } from "@/lib/pharmacist";
import type { PharmacistHistoryItem, PharmacistRequestView } from "@/lib/pharmacist";

/* --------------------------------------------------------------- filters */

export interface FeedFilters {
  search?: string;
  status?: RequestStatus;
  /** Request type filter ("prescription" or "medication"). Omit for both. */
  requestType?: RequestType;
  createdAfter?: string;
  createdBefore?: string;
}

/** Page size for the feed; the backend caps /requests/search `limit` at 100. */
const FEED_PAGE_SIZE = 20;

/**
 * Build the serializable params object for GET /requests/search from UI filters
 * + the current page. Empty/undefined values are dropped so the query key stays
 * stable (avoiding re-fetches on cosmetic filter changes).
 */
function searchParams(filters: FeedFilters, page: number) {
  const params: Record<string, string | number | undefined> = {
    search: filters.search?.trim() || undefined,
    status: filters.status,
    request_type: filters.requestType,
    created_after: filters.createdAfter || undefined,
    created_before: filters.createdBefore || undefined,
    limit: FEED_PAGE_SIZE,
    offset: page * FEED_PAGE_SIZE,
  };
  return params;
}

/* ---------------------------------------------------------------- queries */

/**
 * Paginated pharmacist feed (GET /requests/search). Returns one page of
 * privacy-safe views + whether more pages likely exist (for "Load more").
 * Defaults to active requests when no status filter is set.
 *
 * Polls every 15s as a backstop so a pharmacist tab that was opened AFTER the
 * patient posted the request still catches up without a manual refresh —
 * the cross-tab bus handles the live case, polling handles the late-mount
 * case (the bus is fire-and-forget, not a durable log).
 */
export function usePharmacistFeed(filters: FeedFilters, page: number) {
  const params = searchParams(filters, page);
  return useQuery({
    queryKey: keys.requests.search(params),
    queryFn: async () => {
      const items = await requestsApi.search(params);
      return {
        items: items.map(toPharmacistRequestView),
        hasMore: items.length === FEED_PAGE_SIZE,
      };
    },
    staleTime: 30_000,
    refetchInterval: 15_000,
  });
}

/** Result of the accumulated multi-page feed (F4.1 "load more" aggregation). */
export interface FeedAccumulation {
  /** All items across pages 0..maxPage, deduped by id, in fetch order. */
  items: PharmacistRequestView[];
  /** True if a full page was returned last, so more may exist. */
  hasMore: boolean;
  /** True while any page (including the latest) is loading for the first time. */
  isLoading: boolean;
  /** True if any page failed. */
  isError: boolean;
  /** The first page error, if any (for the error-state UI). */
  error: unknown;
  /** Refetch the latest page (used by the error retry button). */
  refetch: () => void;
  /** True while fetching in the background (refetch/isFetching). */
  isFetching: boolean;
}

/**
 * Accumulate pages 0..maxPage of the feed into a single list (infinite-scroll
 * "Load more" semantics). Uses useQueries so each page is cached under its own
 * key and the latest page drives the "hasMore" + load-more spinner.
 */
export function usePharmacistFeedPages(filters: FeedFilters, maxPage: number): FeedAccumulation {
  const pages = useQueries({
    queries: Array.from({ length: maxPage + 1 }, (_, page) => {
      const params = searchParams(filters, page);
      return {
        queryKey: keys.requests.search(params),
        queryFn: async () => {
          const items = await requestsApi.search(params);
          return {
            items: items.map(toPharmacistRequestView),
            hasMore: items.length === FEED_PAGE_SIZE,
          };
        },
        staleTime: 30_000,
        // Backstop so a freshly-opened pharmacist tab picks up requests
        // posted before the bus subscriber existed.
        refetchInterval: 15_000,
      };
    }),
  });

  const items: PharmacistRequestView[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const it of p.data?.items ?? []) {
      if (!seen.has(it.id)) {
        seen.add(it.id);
        items.push(it);
      }
    }
  }
  const last = pages[maxPage];
  const isLoading = pages.some((p) => p.isLoading);
  const erroredPage = pages.find((p) => p.isError);
  const isError = Boolean(erroredPage);
  const isFetching = pages.some((p) => p.isFetching);

  return {
    items,
    hasMore: Boolean(last?.data?.hasMore),
    isLoading,
    isError,
    error: erroredPage?.error ?? null,
    isFetching,
    refetch: () => void last?.refetch(),
  };
}

/**
 * Single pharmacist feed-detail item.
 *
 * The privacy-safe search endpoint (`GET /requests/search`) takes a single
 * `status` value, but the pharmacist's detail screen must work across every
 * non-terminal + terminal state the pharmacist may legitimately see — most
 * importantly `pending_fulfillment` (the patient accepted this pharmacy's
 * response and is waiting on a confirm) and `fulfilled` (this pharmacy
 * confirmed). The endpoint does NOT support a `status IN (...)` filter, so
 * we issue one call per relevant status and merge. Each call is cached under
 * its own key, so the second+ third call hits React Query's cache after the
 * first invalidation.
 */
export function usePharmacistRequest(id: string | undefined) {
  return useQuery({
    queryKey: keys.requests.pharmacistDetail(id ?? ""),
    queryFn: async (): Promise<PharmacistRequestView | null> => {
      if (!id) return null;
      const statuses: RequestStatus[] = [
        "active",
        "pending_fulfillment",
        "fulfilled",
      ];
      for (const status of statuses) {
        const items = await requestsApi.search({ limit: 100, offset: 0, status });
        const match = items.find((it) => it.id === id);
        if (match) return toPharmacistRequestView(match);
      }
      return null;
    },
    enabled: Boolean(id),
    staleTime: 30_000,
    refetchInterval: 15_000,
  });
}

/**
 * Pharmacist response history (GET /responses/history), mapped to the
 * privacy-safe UI model. The pharmacist's own YES/NO per request is overlaid
 * from the client-side cache (responses.myResponse) when known, since the
 * history endpoint returns only the request list.
 */
export function usePharmacistHistory() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: keys.responses.pharmacistHistory(),
    queryFn: async (): Promise<PharmacistHistoryItem[]> => {
      const requests = await responsesApi.pharmacistHistory();
      return requests.map((r) => {
        const mine = queryClient.getQueryData<{
          response_id?: string;
          response_status: ResponseStatus;
          created_at: string;
        } | null>(keys.responses.myResponse(r.id));
        return toPharmacistHistoryItem(r, mine);
      });
    },
    staleTime: 30_000,
    refetchInterval: 15_000,
  });
}

/** Pharmacist lifetime analytics (GET /analytics/pharmacist). */
export function usePharmacistAnalytics() {
  return useQuery({
    queryKey: keys.analytics.pharmacist(),
    queryFn: (): Promise<PharmacistAnalytics> => analyticsApi.pharmacist(),
    staleTime: 60_000,
    refetchInterval: 30_000,
  });
}

/**
 * The pharmacist's own response to a request.
 *
 * Phase 17 — the source of truth is the server endpoint
 * `GET /responses/by-request/{id}/mine` so the detail page works after a hard
 * reload (or in a tab that didn't do the POST). The React Query cache is
 * also written by `useRespondToRequest` and `useConfirmFulfillment`, so when
 * the cache is fresh (same session, recent action) we skip the network
 * round-trip via `placeholderData: keepPreviousData` + `initialData`.
 *
 * Returns:
 *   - `{ response: ... }`  when the pharmacist has a response
 *   - `{ response: null }` when they haven't responded yet
 *   - `{ response: undefined }` while the query is loading
 */
export function useMyResponseFor(requestId: string | undefined) {
  return useQuery({
    queryKey: keys.responses.myResponse(requestId ?? ""),
    queryFn: async (): Promise<PharmacyResponseRead | null | undefined> => {
      if (!requestId) return undefined;
      // Always hit the server. The queryKey is written by useRespondToRequest /
      // useConfirmFulfillment on same-session actions, so React Query already
      // serves the cached value instantly (it only refetches when stale).
      // Reading the cache inside queryFn (the old behaviour) defeated the
      // refetchInterval entirely — the network call never ran once any value
      // (including null) was cached, so a response made in another tab/device
      // never showed up here.
      return responsesApi.myResponse(requestId);
    },
    enabled: Boolean(requestId),
    staleTime: 30_000,
    refetchInterval: 15_000,
  });
}

/**
 * Pharmacist withdraws their response after the patient accepted them.
 * Phase 17 — only valid while the request is in `pending_fulfillment`; the
 * server returns 409 otherwise. Invalidates feed + detail + history + analytics
 * + notifications on success.
 */
export function useCancelMyResponse() {
  const queryClient = useQueryClient();

  return useMutation<
    PharmacyResponseRead,
    HttpError,
    string
  >({
    mutationFn: (requestId) => responsesApi.cancelMyResponse(requestId),
    onError: (error, requestId) => {
      if (error.status === 0) return;
      if (error.status === 403) {
        toast.error("Only the responding pharmacist can cancel their response.");
      } else if (error.status === 409) {
        toast.error(
          error.message ||
            "Cancellation is only valid while waiting on confirmation.",
        );
      } else if (error.status === 404) {
        toast.error("You haven't responded to this request.");
      } else {
        toast.error(error.message || "We couldn't cancel your response.");
      }
      void queryClient.invalidateQueries({
        queryKey: keys.requests.pharmacistDetail(requestId),
      });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
    },
    onSuccess: (_data, requestId) => {
      // Wipe the per-request cache so the next render sees the cleared state.
      queryClient.setQueryData(keys.responses.myResponse(requestId), null);
      void queryClient.invalidateQueries({ queryKey: keys.requests.all });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
      void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
      void queryClient.invalidateQueries({ queryKey: keys.notifications.all });
      broadcastPharmacistAction(requestId);
      toast.success(t("pharmacist.detail.cancelMyResponseSuccess"));
    },
  });
}

/* ------------------------------------------------------------- mutations */

/**
 * Fan out a pharmacist-response mutation to OTHER tabs over the cross-tab
 * bus. Mirrors the same invalidations the acting tab performs, scoped to the
 * keys that reach the patient's caches too:
 *  - `keys.requests.all` cascades to the patient's `requests.detail(id)`,
 *    `requests.responses(id)`, `requests.feed/history/search` on their tab,
 *    so updates from a pharmacist action appear without a manual refresh.
 *  - `keys.dashboard.patient()` keeps the patient dashboard counts accurate.
 *  - Specific request keys give granular invalidation for the affected id.
 */
function broadcastPharmacistAction(requestId: string): void {
  bus.emit([
    keys.requests.all,
    keys.requests.detail(requestId),
    keys.requests.responses(requestId),
    keys.dashboard.patient(),
    keys.notifications.unreadCount(),
    keys.notifications.all,
  ]);
}

/**
 * Respond YES/NO to a request (POST /requests/{id}/responses) (F4.4/F4.5).
 *
 * After success it records the pharmacist's response in the client cache (so
 * the detail screen disables the controls and the history tab can group by
 * YES/NO) and invalidates feed/detail/history/analytics/notifications. On 409
 * (already responded) it surfaces a friendly message and refreshes caches so
 * any stale optimistic state self-corrects.
 */
export function useRespondToRequest() {
  const queryClient = useQueryClient();

  return useMutation<
    { requestId: string; responseStatus: ResponseStatus; responseId: string },
    HttpError,
    { requestId: string; responseStatus: ResponseStatus }
  >({
    mutationFn: async ({ requestId, responseStatus }) => {
      const created = await requestsApi.respond(requestId, responseStatus);
      return {
        requestId,
        responseStatus: created.response_status,
        responseId: created.id,
      };
    },
    onSuccess: ({ requestId, responseStatus, responseId }) => {
      // Record the pharmacist's own response in the cache (privacy-safe: only
      // their own YES/NO + timestamp + their response id — no patient data).
      // Phase 17 — stored in the same shape as GET /responses/by-request/{id}/mine
      // returns, so useMyResponseFor's cache-first path is type-compatible.
      queryClient.setQueryData(keys.responses.myResponse(requestId), {
        id: responseId,
        request_id: requestId,
        response_status: responseStatus,
        created_at: new Date().toISOString(),
      } satisfies PharmacyResponseRead);

      // Invalidate everything a response touches. `requests.all` covers the
      // feed/search + pharmacist detail keys; the rest are scoped explicitly.
      // `exact: false` is required — `keys.requests.all` is a PREFIX
      // (= ["requests"]) and React Query v5 defaults `invalidateQueries`
      // to exact match, which would match NO query. Same fix as
      // `useNotificationStream` and `usePatientRequests`.
      void queryClient.invalidateQueries({
        queryKey: keys.requests.all,
        exact: false,
      });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
      void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
      void queryClient.invalidateQueries({
        queryKey: keys.notifications.all,
        exact: false,
      });

      // Broadcast to other tabs of either user so the patient side refreshes
      // without a manual reload.
      broadcastPharmacistAction(requestId);

      toast.success(
        responseStatus === "YES"
          ? t("pharmacist.respond.successAvailable")
          : t("pharmacist.respond.successNotAvailable"),
      );
    },
    onError: (error, vars) => {
      const status = error.status;
      if (status === 0) return; // network/cancel — nothing to toast
      if (status === 409) {
        toast.error(t("pharmacist.errors.alreadyResponded"));
      } else if (status === 403) {
        toast.error(t("pharmacist.errors.notApproved"));
      } else if (status === 404) {
        toast.error(t("pharmacist.errors.notFound"));
      } else if (status === 400) {
        toast.error(t("pharmacist.errors.badRequest"));
      } else if (status === 429) {
        toast.error(t("pharmacist.errors.rateLimited"));
      } else {
        toast.error(error.message || t("pharmacist.errors.generic"));
      }
      // Refresh caches so any stale client state self-corrects.
      void queryClient.invalidateQueries({
        queryKey: keys.requests.pharmacistDetail(vars.requestId),
      });
    },
  });
}

/** Normalized error message for catch sites that aren't a hook. */
export function pharmacistErrorMessage(err: unknown): string {
  return toHttpError(err).message;
}

/**
 * Pharmacist confirms fulfilment of a request (Phase 17).
 *
 * Only the responding pharmacist may call this; the backend returns 403 if
 * the caller is not the author of the accepted response. The hook refreshes
 * feed + detail + history + analytics + notifications on success and surfaces
 * a friendly toast.
 */
export function useConfirmFulfillment() {
  const queryClient = useQueryClient();

  return useMutation<{ requestId: string }, HttpError, string>({
    mutationFn: (requestId) => requestsApi.confirmFulfillment(requestId).then(() => ({ requestId })),
    onError: (error, requestId) => {
      if (error.status === 0) return; // network / cancel
      if (error.status === 403) {
        toast.error("Only the accepted pharmacy can confirm fulfilment.");
      } else if (error.status === 409) {
        toast.error(
          error.message ||
            "This request is no longer waiting on confirmation.",
        );
      } else if (error.status === 404) {
        toast.error("That request no longer exists.");
      } else {
        toast.error(error.message || t("pharmacist.errors.generic"));
      }
      // Refresh so the UI reflects the authoritative server state.
      void queryClient.invalidateQueries({
        queryKey: keys.requests.pharmacistDetail(requestId),
      });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
    },
    onSuccess: (_data, requestId) => {
      void queryClient.invalidateQueries({ queryKey: keys.requests.all });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
      void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
      void queryClient.invalidateQueries({ queryKey: keys.notifications.all });
      broadcastPharmacistAction(requestId);
      toast.success(t("pharmacist.detail.confirmFulfillmentSuccess"));
    },
  });
}

/**
 * Re-open a fulfilled request from the pharmacist side.
 *
 * Transitions ``fulfilled`` → ``active`` and clears
 * ``accepted_response_id`` + ``fulfilled_at`` + ``fulfilled_by_response_id``.
 * The patient receives a ``fulfillment_reversed`` notification.
 */
export function useUndoFulfillment() {
  const queryClient = useQueryClient();

  return useMutation<{ requestId: string }, HttpError, string>({
    mutationFn: (requestId) => requestsApi.undoFulfillment(requestId).then(() => ({ requestId })),
    onError: (error, requestId) => {
      if (error.status === 0) return; // network / cancel
      if (error.status === 403) {
        toast.error("Only the accepted pharmacy can undo this fulfilment.");
      } else if (error.status === 409) {
        toast.error(
          error.message ||
            "This request is no longer fulfilled. The other party may have already undone it.",
        );
      } else if (error.status === 404) {
        toast.error("That request no longer exists.");
      } else {
        toast.error(error.message || t("pharmacist.errors.generic"));
      }
      void queryClient.invalidateQueries({
        queryKey: keys.requests.pharmacistDetail(requestId),
      });
    },
    onSuccess: (_data, requestId) => {
      void queryClient.invalidateQueries({ queryKey: keys.requests.all });
      void queryClient.invalidateQueries({
        queryKey: keys.responses.pharmacistHistory(),
      });
      void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
      void queryClient.invalidateQueries({ queryKey: keys.notifications.all });
      broadcastPharmacistAction(requestId);
      toast.success("Reopened. The patient has been notified.");
    },
  });
}
