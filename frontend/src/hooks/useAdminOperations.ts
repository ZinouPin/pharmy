/**
 * React Query hooks for the admin operations dashboard (F10).
 *
 * Pattern mirrors `useAdmin.ts`:
 *   * `useQuery` for read endpoints (15s refetchInterval for the
 *     dashboard payload, 30s for the detail).
 *   * Mutations use `useMutation` (none in this surface — the
 *     dashboard is read-only by design).
 *   * SSE subscription is owned by `useAdminEventsStream` and lives
 *     in the page component (it needs lifecycle hooks + a query
 *     client to push events into the cache).
 */
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";

import {
  adminOperationsApi,
  type AdminEventFilters,
  type AdminRequestListFilters,
  type OperationsDashboardFilters,
  type TopPharmaciesFilters,
} from "@/api/adminOperations";
import { keys } from "@/api/keys";
import type {
  AdminEventListResponse,
  AdminRequestDetail,
  AdminRequestListResponse,
  OperationsDashboardResponse,
  RequestDeleteImpactRead,
  RequestDeleteResponse,
  SystemHealthSnapshot,
  TopPharmaciesResponse,
} from "@/types/domain";

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_EVENT_PAGE_SIZE = 5;
const DEFAULT_LEADERBOARD_SIZE = 10;

export function useAdminOperationsDashboard(
  filters: OperationsDashboardFilters = {},
  options?: Omit<
    UseQueryOptions<OperationsDashboardResponse>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<OperationsDashboardResponse>({
    queryKey: keys.admin.operations.dashboard(filters),
    queryFn: () => adminOperationsApi.dashboard(filters),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function useAdminOperationsRequests(
  filters: AdminRequestListFilters = {},
  options?: Omit<
    UseQueryOptions<AdminRequestListResponse>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<AdminRequestListResponse>({
    queryKey: keys.admin.operations.requests({
      requestType: filters.requestType,
      statuses: filters.statuses,
      pharmacyId: filters.pharmacyId,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      search: filters.search,
      sort: filters.sort,
      limit: filters.limit ?? DEFAULT_PAGE_SIZE,
      offset: filters.offset ?? 0,
    }),
    queryFn: () => adminOperationsApi.listRequests(filters),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function useAdminOperationsRequestDetail(
  requestId: string | undefined,
  options?: Omit<
    UseQueryOptions<AdminRequestDetail>,
    "queryKey" | "queryFn" | "enabled"
  >,
) {
  return useQuery<AdminRequestDetail>({
    queryKey: keys.admin.operations.requestDetail(requestId ?? ""),
    queryFn: () => adminOperationsApi.getRequestDetail(requestId as string),
    enabled: Boolean(requestId),
    refetchInterval: 30_000,
    ...options,
  });
}

export function useAdminOperationsTopPharmacies(
  filters: TopPharmaciesFilters = {},
  options?: Omit<
    UseQueryOptions<TopPharmaciesResponse>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<TopPharmaciesResponse>({
    queryKey: keys.admin.operations.topPharmacies({
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      sortBy: filters.sortBy,
      limit: filters.limit ?? DEFAULT_LEADERBOARD_SIZE,
    }),
    queryFn: () => adminOperationsApi.listTopPharmacies(filters),
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function useAdminOperationsEvents(
  filters: AdminEventFilters = {},
  options?: Omit<
    UseQueryOptions<AdminEventListResponse>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<AdminEventListResponse>({
    queryKey: keys.admin.operations.events({
      kinds: filters.kinds,
      requestType: filters.requestType,
      pharmacyId: filters.pharmacyId,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      aiOnly: filters.aiOnly,
      complianceOnly: filters.complianceOnly,
      cursor: filters.cursor,
      limit: filters.limit ?? DEFAULT_EVENT_PAGE_SIZE,
    }),
    queryFn: () => adminOperationsApi.listEvents(filters),
    refetchInterval: 15_000,
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function useAdminOperationsHealth(
  options?: Omit<
    UseQueryOptions<SystemHealthSnapshot>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery<SystemHealthSnapshot>({
    queryKey: keys.admin.operations.health(),
    queryFn: () => adminOperationsApi.getHealth(),
    refetchInterval: 10_000,
    placeholderData: (prev) => prev,
    ...options,
  });
}

// ---------------------------------------------------------------------------
// Mutations — admin delete request + replace image
// ---------------------------------------------------------------------------

export function useRequestDeleteImpact(
  requestId: string | undefined,
  options?: Omit<
    UseQueryOptions<RequestDeleteImpactRead>,
    "queryKey" | "queryFn" | "enabled"
  >,
) {
  return useQuery<RequestDeleteImpactRead>({
    queryKey: ["admin", "operations", "delete-impact", requestId],
    queryFn: () => adminOperationsApi.deleteImpactRequest(requestId as string),
    enabled: Boolean(requestId),
    ...options,
  });
}

export function useDeleteRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) => adminOperationsApi.deleteRequest(requestId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: keys.admin.operations.all,
        exact: false,
      });
    },
  });
}

export function useReplaceRequestImage(requestId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) =>
      adminOperationsApi.replaceRequestImage(requestId as string, file),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: keys.admin.operations.all,
        exact: false,
      });
      queryClient.invalidateQueries({
        queryKey: keys.admin.operations.requestDetail(requestId ?? ""),
        exact: true,
      });
    },
  });
}
