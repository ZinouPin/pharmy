/** Admin API (F1.4). Mirrors /admin/*. Admin-only. */
import { http } from "@/api/client";
import type {
  AdminDashboardStats,
  AdminUserDetail,
  AdminUserListItem,
  AuditLog,
  MaintenanceStatus,
  MessageResponse,
  PendingPharmacist,
  PharmacyAdmin,
  PharmacyPerkResponse,
  UserRole,
  UserStatus,
} from "@/types/domain";

export interface AdminUserFilters {
  role?: UserRole;
  status?: UserStatus;
  limit?: number;
  offset?: number;
}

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
} as const;
