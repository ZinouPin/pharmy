/**
 * API barrel. Import resources from here:
 *   import { authApi, requestsApi } from "@/api";
 */
export { api, http, HttpError, toHttpError, configureHttp } from "@/api/client";
export type { HttpHandlers } from "@/api/client";
export { keys } from "@/api/keys";
export { authApi } from "@/api/auth";
export type { PatientRegisterPayload, PharmacistRegisterPayload } from "@/api/auth";
export { requestsApi } from "@/api/requests";
export type { SearchParams, FeedItem } from "@/api/requests";
export { responsesApi } from "@/api/responses";
export { profileApi } from "@/api/profile";
export type {
  PatientProfile,
  PatientProfileUpdate,
  PharmacistProfile,
  PharmacistProfileUpdate,
} from "@/api/profile";
export { notificationsApi } from "@/api/notifications";
export { devicesApi } from "@/api/devices";
export { pushApi } from "@/api/push";
export { dashboardApi, analyticsApi } from "@/api/dashboard";
export { adminApi } from "@/api/admin";
export type { AdminUserFilters } from "@/api/admin";
export { adminPhotosApi } from "@/api/admin";
export { manualReviewsApi } from "@/api/admin";
export { complianceReviewsApi } from "@/api/admin";
export { adminOperationsApi } from "@/api/adminOperations";
export type {
  OperationsDashboardFilters,
  AdminRequestListFilters,
  AdminEventFilters,
  TopPharmaciesFilters,
} from "@/api/adminOperations";
export { exchangeApi } from "@/api/exchange";
export { fetchBlobUrl, looksLikeImage } from "@/api/media";
export { uploadFile } from "@/api/upload";
export type {
  UploadOptions,
  UploadProgress,
  UploadHandle,
  MultipartFields,
} from "@/api/upload";
