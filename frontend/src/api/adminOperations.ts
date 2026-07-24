/**
 * Admin Operations & Analytics Dashboard API client (F10).
 *
 * Mirrors the backend's `/admin/operations/*` routes. All methods
 * require an admin bearer (the axios client attaches the token; the
 * backend rejects non-admin callers with 403).
 */
import { http } from "@/api/client";
import type {
  AdminEventListResponse,
  AdminRequestDetail,
  AdminRequestListResponse,
  OperationsDashboardResponse,
  OperationsSort,
  RequestDeleteImpactRead,
  RequestDeleteResponse,
  SystemHealthSnapshot,
  TopPharmaciesResponse,
  TopPharmaciesSortBy,
} from "@/types/domain";

export interface OperationsDashboardFilters {
  dateFrom?: string;
  dateTo?: string;
}

export interface AdminRequestListFilters {
  requestType?: "prescription" | "medication";
  statuses?: string[];
  pharmacyId?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  sort?: OperationsSort;
  limit?: number;
  offset?: number;
}

export interface AdminEventFilters {
  kinds?: string[];
  requestType?: "prescription" | "medication";
  pharmacyId?: string;
  dateFrom?: string;
  dateTo?: string;
  aiOnly?: boolean;
  complianceOnly?: boolean;
  cursor?: string;
  limit?: number;
}

export interface TopPharmaciesFilters {
  dateFrom?: string;
  dateTo?: string;
  sortBy?: TopPharmaciesSortBy;
  limit?: number;
}

export const adminOperationsApi = {
  dashboard(filters: OperationsDashboardFilters = {}): Promise<OperationsDashboardResponse> {
    const params: Record<string, string> = {};
    if (filters.dateFrom) params.date_from = filters.dateFrom;
    if (filters.dateTo) params.date_to = filters.dateTo;
    return http<OperationsDashboardResponse>({
      method: "GET",
      url: "/admin/operations/dashboard",
      params,
    });
  },

  listRequests(filters: AdminRequestListFilters = {}): Promise<AdminRequestListResponse> {
    const params: Record<string, string> = {};
    if (filters.requestType) params.request_type = filters.requestType;
    if (filters.statuses && filters.statuses.length) {
      params.statuses = filters.statuses.join(",");
    }
    if (filters.pharmacyId) params.pharmacy_id = filters.pharmacyId;
    if (filters.dateFrom) params.date_from = filters.dateFrom;
    if (filters.dateTo) params.date_to = filters.dateTo;
    if (filters.search) params.search = filters.search;
    if (filters.sort) params.sort = filters.sort;
    if (filters.limit != null) params.limit = String(filters.limit);
    if (filters.offset != null) params.offset = String(filters.offset);
    return http<AdminRequestListResponse>({
      method: "GET",
      url: "/admin/operations/requests",
      params,
    });
  },

  getRequestDetail(requestId: string): Promise<AdminRequestDetail> {
    return http<AdminRequestDetail>({
      method: "GET",
      url: `/admin/operations/requests/${requestId}`,
    });
  },

  requestImageUrl(requestId: string): string {
    return `/admin/operations/requests/${requestId}/image`;
  },

  listTopPharmacies(
    filters: TopPharmaciesFilters = {},
  ): Promise<TopPharmaciesResponse> {
    const params: Record<string, string> = {};
    if (filters.dateFrom) params.date_from = filters.dateFrom;
    if (filters.dateTo) params.date_to = filters.dateTo;
    if (filters.sortBy) params.sort_by = filters.sortBy;
    if (filters.limit != null) params.limit = String(filters.limit);
    return http<TopPharmaciesResponse>({
      method: "GET",
      url: "/admin/operations/pharmacies",
      params,
    });
  },

  listEvents(filters: AdminEventFilters = {}): Promise<AdminEventListResponse> {
    const params: Record<string, string> = {};
    if (filters.kinds && filters.kinds.length) {
      params.kinds = filters.kinds.join(",");
    }
    if (filters.requestType) params.request_type = filters.requestType;
    if (filters.pharmacyId) params.pharmacy_id = filters.pharmacyId;
    if (filters.dateFrom) params.date_from = filters.dateFrom;
    if (filters.dateTo) params.date_to = filters.dateTo;
    if (filters.aiOnly) params.ai_only = "true";
    if (filters.complianceOnly) params.compliance_only = "true";
    if (filters.cursor) params.cursor = filters.cursor;
    if (filters.limit != null) params.limit = String(filters.limit);
    return http<AdminEventListResponse>({
      method: "GET",
      url: "/admin/operations/events",
      params,
    });
  },

  getHealth(): Promise<SystemHealthSnapshot> {
    return http<SystemHealthSnapshot>({
      method: "GET",
      url: "/admin/operations/health",
    });
  },

  deleteImpactRequest(requestId: string): Promise<RequestDeleteImpactRead> {
    return http<RequestDeleteImpactRead>({
      method: "GET",
      url: `/admin/operations/requests/${requestId}/delete-impact`,
    });
  },

  deleteRequest(requestId: string): Promise<RequestDeleteResponse> {
    return http<RequestDeleteResponse>({
      method: "DELETE",
      url: `/admin/operations/requests/${requestId}`,
    });
  },

  replaceRequestImage(requestId: string, file: File): Promise<{ message: string; image_path: string }> {
    const formData = new FormData();
    formData.append("image", file);
    return http<{ message: string; image_path: string }>({
      method: "POST",
      url: `/admin/operations/requests/${requestId}/image`,
      data: formData,
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  /**
   * The SSE stream URL is opened with a custom Authorization header
   * (the browser's EventSource cannot set headers). The frontend
   * implementation lives in `sse/adminEventsSse.ts`.
   */
  eventsStreamUrl(): string {
    return "/admin/operations/events/stream";
  },
};
