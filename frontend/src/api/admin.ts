/** Admin API (F1.4). Mirrors /admin/*. Admin-only. */
import { http } from "@/api/client";
import type {
  AdminDashboardStats,
  AdminPhotoPreviewResponse,
  AdminPhotoPurgeAllResponse,
  AdminPhotoPurgeImpact,
  AdminPhotoPurgeStaleResponse,
  AdminUserDetail,
  AdminUserListItem,
  AuditLog,
  ComplianceReviewApprovedResponse,
  ComplianceReviewDetail,
  ComplianceReviewListResponse,
  ComplianceReviewRedactResponse,
  DeleteImpact,
  MaintenanceStatus,
  ManualReviewApprovedResponse,
  ManualReviewDetail,
  ManualReviewListResponse,
  ManualReviewRedactResponse,
  MessageResponse,
  PendingPharmacist,
  PharmacyAdmin,
  PharmacyPerkResponse,
  GpsLocationResponse,
  UserDeleteResponse,
  UserRole,
  UserStatus,
} from "@/types/domain";

export interface AdminUserFilters {
  role?: UserRole;
  status?: UserStatus;
  limit?: number;
  offset?: number;
}

export const adminPhotosApi = {
  /** Preflight counts for photo-purge operations. */
  purgeImpact(): Promise<AdminPhotoPurgeImpact> {
    return http<AdminPhotoPurgeImpact>({ method: "GET", url: "/admin/photos/purge-impact" });
  },

  /** Force the retention sweep now (delete stale files only). */
  purgeStale(): Promise<AdminPhotoPurgeStaleResponse> {
    return http<AdminPhotoPurgeStaleResponse>({ method: "POST", url: "/admin/photos/purge-stale" });
  },

  /** Delete ALL prescription-image files regardless of age.
   *  ``confirm`` is a typed-string gate — must be ``"PURGE ALL"``.
   */
  purgeAll(confirm: string): Promise<AdminPhotoPurgeAllResponse> {
    return http<AdminPhotoPurgeAllResponse>({
      method: "POST",
      url: "/admin/photos/purge-all",
      data: { confirm },
    });
  },

  /** Paginated preview of prescription-image rows (admin-only). */
  preview(params?: {
    scope?: string;
    offset?: number;
    limit?: number;
  }): Promise<AdminPhotoPreviewResponse> {
    return http<AdminPhotoPreviewResponse>({
      method: "GET",
      url: "/admin/photos/preview",
      params,
    });
  },
} as const;

export const adminApi = {
  dashboard(): Promise<AdminDashboardStats> {
    return http<AdminDashboardStats>({ method: "GET", url: "/admin/dashboard" });
  },

  pendingPharmacists(): Promise<PendingPharmacist[]> {
    return http<PendingPharmacist[]>({ method: "GET", url: "/admin/pharmacists/pending" });
  },

  approvePharmacist(userId: string): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: `/admin/pharmacists/${userId}/approve` });
  },

  rejectPharmacist(userId: string): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: `/admin/pharmacists/${userId}/reject` });
  },

  /** Proof document URL (FileResponse, admin-only). */
  pharmacistDocumentUrl(userId: string): string {
    return `/admin/pharmacists/${userId}/document`;
  },

  auditLogs(limit = 100, offset = 0): Promise<AuditLog[]> {
    return http<AuditLog[]>({
      method: "GET",
      url: "/admin/audit-logs",
      params: { limit, offset },
    });
  },

  users(filters: AdminUserFilters): Promise<AdminUserListItem[]> {
    return http<AdminUserListItem[]>({
      method: "GET",
      url: "/admin/users",
      params: filters,
    });
  },

  userDetail(userId: string): Promise<AdminUserDetail> {
    return http<AdminUserDetail>({ method: "GET", url: `/admin/users/${userId}` });
  },

  suspend(userId: string): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: `/admin/users/${userId}/suspend` });
  },

  reactivate(userId: string): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: `/admin/users/${userId}/reactivate` });
  },

  /** Preflight count of what a user deletion will cascade (F9.3). */
  getDeleteImpact(userId: string): Promise<DeleteImpact> {
    return http<DeleteImpact>({
      method: "GET",
      url: `/admin/users/${userId}/delete-impact`,
    });
  },

  /** Hard-delete a user with CASCADE (F9.3). 400 for self/admin; 404 if missing. */
  deleteUser(userId: string): Promise<UserDeleteResponse> {
    return http<UserDeleteResponse>({
      method: "DELETE",
      url: `/admin/users/${userId}`,
    });
  },

  maintenanceStatus(): Promise<MaintenanceStatus> {
    return http<MaintenanceStatus>({ method: "GET", url: "/admin/maintenance/status" });
  },

  enableMaintenance(): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: "/admin/maintenance/enable" });
  },

  disableMaintenance(): Promise<MessageResponse> {
    return http<MessageResponse>({ method: "POST", url: "/admin/maintenance/disable" });
  },

  pharmacies(params?: {
    perk?: boolean;
    navigationPerk?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<PharmacyAdmin[]> {
    return http<PharmacyAdmin[]>({
      method: "GET",
      url: "/admin/pharmacies",
      params,
    });
  },

  grantPhonePerk(userId: string): Promise<PharmacyPerkResponse> {
    return http<PharmacyPerkResponse>({
      method: "POST",
      url: `/admin/pharmacies/${userId}/phone-perk`,
    });
  },

  revokePhonePerk(userId: string): Promise<PharmacyPerkResponse> {
    return http<PharmacyPerkResponse>({
      method: "DELETE",
      url: `/admin/pharmacies/${userId}/phone-perk`,
    });
  },

  grantNavigationPerk(userId: string): Promise<PharmacyPerkResponse> {
    return http<PharmacyPerkResponse>({
      method: "POST",
      url: `/admin/pharmacies/${userId}/navigation-perk`,
    });
  },

  revokeNavigationPerk(userId: string): Promise<PharmacyPerkResponse> {
    return http<PharmacyPerkResponse>({
      method: "DELETE",
      url: `/admin/pharmacies/${userId}/navigation-perk`,
    });
  },

  /** PUT /admin/pharmacies/{id}/gps-location — admin-only GPS coordinates. */
  setGpsLocation(userId: string, latitude: number, longitude: number): Promise<GpsLocationResponse> {
    return http<GpsLocationResponse>({
      method: "PUT",
      url: `/admin/pharmacies/${userId}/gps-location`,
      data: { latitude, longitude },
    });
  },

  /** DELETE /admin/pharmacies/{id}/gps-location — clear back to NULL. */
  clearGpsLocation(userId: string): Promise<GpsLocationResponse> {
    return http<GpsLocationResponse>({
      method: "DELETE",
      url: `/admin/pharmacies/${userId}/gps-location`,
    });
  },
} as const;

export const manualReviewsApi = {
  list(limit = 100, offset = 0): Promise<ManualReviewListResponse> {
    return http<ManualReviewListResponse>({
      method: "GET",
      url: "/admin/manual-reviews",
      params: { limit, offset },
    });
  },

  detail(reviewId: string): Promise<ManualReviewDetail> {
    return http<ManualReviewDetail>({
      method: "GET",
      url: `/admin/manual-reviews/${reviewId}`,
    });
  },

  imageUrl(reviewId: string): string {
    return `/admin/manual-reviews/${reviewId}/image`;
  },

  heartbeat(reviewId: string): Promise<{ locked_by: string; locked_by_name: string; lock_expires_at: string; is_current_admin: boolean; message: string }> {
    return http({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/heartbeat`,
    });
  },

  cancelReview(reviewId: string): Promise<MessageResponse> {
    return http<MessageResponse>({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/cancel-review`,
    });
  },

  approve(reviewId: string): Promise<ManualReviewApprovedResponse> {
    return http<ManualReviewApprovedResponse>({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/approve`,
    });
  },

  approveWithEdit(reviewId: string, image: File): Promise<ManualReviewApprovedResponse> {
    const form = new FormData();
    form.set("image", image);
    return http<ManualReviewApprovedResponse>({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/approve-with-edit`,
      data: form,
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  redact(reviewId: string, image: File): Promise<ManualReviewRedactResponse> {
    const form = new FormData();
    form.set("image", image);
    return http<ManualReviewRedactResponse>({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/redact`,
      data: form,
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  reject(reviewId: string, reason?: string): Promise<MessageResponse> {
    return http<MessageResponse>({
      method: "POST",
      url: `/admin/manual-reviews/${reviewId}/reject`,
      data: { reason: reason ?? null },
    });
  },
} as const;

export const complianceReviewsApi = {
  list(limit = 100, offset = 0): Promise<ComplianceReviewListResponse> {
    return http<ComplianceReviewListResponse>({
      method: "GET",
      url: "/admin/compliance-reviews",
      params: { limit, offset },
    });
  },

  detail(reviewId: string): Promise<ComplianceReviewDetail> {
    return http<ComplianceReviewDetail>({
      method: "GET",
      url: `/admin/compliance-reviews/${reviewId}`,
    });
  },

  imageUrl(reviewId: string): string {
    return `/admin/compliance-reviews/${reviewId}/image`;
  },

  heartbeat(reviewId: string): Promise<{ locked_by: string; locked_by_name: string; lock_expires_at: string; is_current_admin: boolean; message: string }> {
    return http({
      method: "POST",
      url: `/admin/compliance-reviews/${reviewId}/heartbeat`,
    });
  },

  cancelReview(reviewId: string): Promise<MessageResponse> {
    return http<MessageResponse>({
      method: "POST",
      url: `/admin/compliance-reviews/${reviewId}/cancel-review`,
    });
  },

  approve(reviewId: string): Promise<ComplianceReviewApprovedResponse> {
    return http<ComplianceReviewApprovedResponse>({
      method: "POST",
      url: `/admin/compliance-reviews/${reviewId}/approve`,
    });
  },

  redact(reviewId: string, image: File): Promise<ComplianceReviewRedactResponse> {
    const form = new FormData();
    form.set("image", image);
    return http<ComplianceReviewRedactResponse>({
      method: "POST",
      url: `/admin/compliance-reviews/${reviewId}/redact`,
      data: form,
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  reject(reviewId: string, reason?: string): Promise<MessageResponse> {
    return http<MessageResponse>({
      method: "POST",
      url: `/admin/compliance-reviews/${reviewId}/reject`,
      data: { reason: reason ?? null },
    });
  },
} as const;
