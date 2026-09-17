/**
 * Admin hooks (F5).
 *
 * React Query wrappers around the admin API surface. Provides a single place for
 * cache keys, optimistic updates, invalidation, and polling for all admin pages.
 */
import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { adminApi, adminPhotosApi, keys } from "@/api";
import type { AdminUserFilters } from "@/api/admin";
import { toHttpError } from "@/api/client";
import type {
  AdminUserDetail,
  AdminUserListItem,
  PendingPharmacist,
  PharmacyAdmin,
} from "@/types/domain";

/* ------------------------------------------------------- dashboard */

/** Fetch admin dashboard stats. */
export function useAdminDashboard() {
  return useQuery({
    queryKey: keys.admin.dashboard(),
    queryFn: () => adminApi.dashboard(),
  });
}

/* ------------------------------------------- pending pharmacists */

/** Fetch the pending pharmacist approval queue. */
export function usePendingPharmacists() {
  return useQuery({
    queryKey: keys.admin.pendingPharmacists(),
    queryFn: () => adminApi.pendingPharmacists(),
  });
}

/** Approve a pending pharmacist with optimistic removal from the queue. */
export function useApprovePharmacist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.approvePharmacist(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pendingPharmacists() });
      const previous = queryClient.getQueryData<PendingPharmacist[]>(
        keys.admin.pendingPharmacists(),
      );
      queryClient.setQueryData<PendingPharmacist[]>(
        keys.admin.pendingPharmacists(),
        (old) => old?.filter((p) => p.user_id !== userId) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pendingPharmacists(), ctx.previous);
      }
      const httpError = toHttpError(_err);
      if (httpError.status === 409) {
        toast.error("This pharmacist has already been reviewed.");
      } else {
        toast.error("Couldn't approve pharmacist.");
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pendingPharmacists() });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/** Reject a pending pharmacist with optimistic removal from the queue. */
export function useRejectPharmacist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.rejectPharmacist(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pendingPharmacists() });
      const previous = queryClient.getQueryData<PendingPharmacist[]>(
        keys.admin.pendingPharmacists(),
      );
      queryClient.setQueryData<PendingPharmacist[]>(
        keys.admin.pendingPharmacists(),
        (old) => old?.filter((p) => p.user_id !== userId) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pendingPharmacists(), ctx.previous);
      }
      const httpError = toHttpError(_err);
      if (httpError.status === 409) {
        toast.error("This pharmacist has already been reviewed.");
      } else {
        toast.error("Couldn't reject pharmacist.");
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pendingPharmacists() });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/* ------------------------------------------------------- user mgmt */

/** Fetch paginated admin user list. */
export function useAdminUsers(filters: AdminUserFilters) {
  return useQuery({
    queryKey: keys.admin.users({
      role: filters.role,
      status: filters.status,
      limit: filters.limit ?? 25,
      offset: filters.offset ?? 0,
    }),
    queryFn: () => adminApi.users(filters),
  });
}

/** Fetch a single user's admin detail. */
export function useAdminUserDetail(userId: string) {
  return useQuery({
    queryKey: keys.admin.userDetail(userId),
    queryFn: () => adminApi.userDetail(userId),
    enabled: Boolean(userId),
  });
}

/** Suspend a user with optimistic status update. */
export function useSuspendUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.suspend(userId),
    onMutate: (userId) => {
      void queryClient.cancelQueries({ queryKey: ["admin", "users"] });
      const previousDetail = queryClient.getQueryData<AdminUserDetail>(
        keys.admin.userDetail(userId),
      );
      if (previousDetail) {
        queryClient.setQueryData<AdminUserDetail>(keys.admin.userDetail(userId), {
          ...previousDetail,
          status: "suspended",
        });
      }
      return { previousDetail };
    },
    onError: (_err, userId, ctx) => {
      if (ctx?.previousDetail) {
        queryClient.setQueryData(keys.admin.userDetail(userId), ctx.previousDetail);
      }
      const httpError = toHttpError(_err);
      if (httpError.status === 400) {
        toast.error("You can't suspend your own account.");
      } else {
        toast.error("Couldn't suspend user.");
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/** Reactivate a suspended user with optimistic status update. */
export function useReactivateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.reactivate(userId),
    onMutate: (userId) => {
      const previousDetail = queryClient.getQueryData<AdminUserDetail>(
        keys.admin.userDetail(userId),
      );
      if (previousDetail) {
        queryClient.setQueryData<AdminUserDetail>(keys.admin.userDetail(userId), {
          ...previousDetail,
          status: "active",
        });
      }
      return { previousDetail };
    },
    onError: (_err, userId, ctx) => {
      if (ctx?.previousDetail) {
        queryClient.setQueryData(keys.admin.userDetail(userId), ctx.previousDetail);
      }
      toast.error("Couldn't reactivate user.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/** Hard-delete a user (F9.3). Optimistic removal from the list cache. */
export function useDeleteUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.deleteUser(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: ["admin", "users"] });
      // P1-10 fix: snapshot the EXACT per-page query key for each
      // paginated list cache entry, not a hardcoded shared key. The
      // previous implementation pushed `[`[`admin`, `users`], old]`
      // for every paginated list it touched, then tried to restore
      // every rollback write to the SAME key — clobbering each
      // other and never restoring the real per-page caches. After a
      // failed delete, the UI would show the user as deleted until
      // the next refetch (~30s later) even though the row still
      // exists on the server.
      const previousLists: Array<[readonly unknown[], AdminUserListItem[]]> = [];
      // Capture the actual per-page entries before we mutate them.
      const entries = queryClient.getQueriesData<AdminUserListItem[]>({
        queryKey: ["admin", "users"],
      });
      for (const [key, value] of entries) {
        previousLists.push([key, value]);
      }
      // Now apply the optimistic removal to each page.
      queryClient.setQueriesData<AdminUserListItem[]>(
        { queryKey: ["admin", "users"] },
        (old) => {
          if (!old) return old;
          return old.filter((u) => u.id !== userId);
        },
      );
      return { previousLists };
    },
    onError: (_err, userId, ctx) => {
      if (ctx?.previousLists) {
        for (const [key, value] of ctx.previousLists) {
          queryClient.setQueryData(key, value);
        }
      }
      const httpError = toHttpError(_err);
      if (httpError.status === 400) {
        toast.error("You can't delete this user.");
      } else if (httpError.status === 404) {
        toast.error("User no longer exists.");
      } else {
        toast.error("Couldn't delete user.");
      }
    },
    onSuccess: () => {
      toast.success("User deleted.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

/* ------------------------------------------------------- audit logs */

/** Fetch paginated audit logs. */
export function useAdminAuditLogs(limit = 50, offset = 0) {
  return useQuery({
    queryKey: keys.admin.auditLogs(limit, offset),
    queryFn: () => adminApi.auditLogs(limit, offset),
  });
}

/* ------------------------------------------------------- maintenance */

/** Fetch maintenance mode status. */
export function useAdminMaintenance() {
  return useQuery({
    queryKey: keys.admin.maintenance(),
    queryFn: () => adminApi.maintenanceStatus(),
  });
}

/** Enable maintenance mode with confirmation. */
export function useEnableMaintenance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => adminApi.enableMaintenance(),
    onSuccess: () => {
      toast.success("Maintenance mode enabled.");
    },
    onError: () => {
      toast.error("Couldn't enable maintenance mode.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.maintenance() });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/** Disable maintenance mode. */
export function useDisableMaintenance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => adminApi.disableMaintenance(),
    onSuccess: () => {
      toast.success("Maintenance mode disabled.");
    },
    onError: () => {
      toast.error("Couldn't disable maintenance mode.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.maintenance() });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

/* ------------------------------------------------- pharmacies (perk) */

export interface PharmacyFilters {
  perk?: boolean;
  limit?: number;
  offset?: number;
}

export function useAdminPharmacies(filters: PharmacyFilters) {
  return useQuery({
    queryKey: keys.admin.pharmacies({
      perk: filters.perk,
      limit: filters.limit ?? 50,
      offset: filters.offset ?? 0,
    }),
    queryFn: () => adminApi.pharmacies(filters),
  });
}

export function useGrantPhonePerk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.grantPhonePerk(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pharmacies() });
      const previous = queryClient.getQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
      );
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === userId ? { ...p, phone_perk_granted: true } : p,
          ) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pharmacies(), ctx.previous);
      }
      toast.error("Couldn't grant phone-disclosure perk.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

export function useRevokePhonePerk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.revokePhonePerk(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pharmacies() });
      const previous = queryClient.getQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
      );
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === userId ? { ...p, phone_perk_granted: false } : p,
          ) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pharmacies(), ctx.previous);
      }
      toast.error("Couldn't revoke phone-disclosure perk.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

export function useGrantNavigationPerk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.grantNavigationPerk(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pharmacies() });
      const previous = queryClient.getQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
      );
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === userId ? { ...p, navigation_perk_granted: true } : p,
          ) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pharmacies(), ctx.previous);
      }
      toast.error("Couldn't grant navigation perk.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

export function useRevokeNavigationPerk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.revokeNavigationPerk(userId),
    onMutate: async (userId) => {
      await queryClient.cancelQueries({ queryKey: keys.admin.pharmacies() });
      const previous = queryClient.getQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
      );
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === userId ? { ...p, navigation_perk_granted: false } : p,
          ) ?? [],
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.admin.pharmacies(), ctx.previous);
      }
      toast.error("Couldn't revoke navigation perk.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

/* ------------------------------------------------ GPS location */

/** Set a pharmacy's admin GPS coordinates (server-validated ranges). */
export function useSetGpsLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, latitude, longitude }: { userId: string; latitude: number; longitude: number }) =>
      adminApi.setGpsLocation(userId, latitude, longitude),
    onSuccess: (res) => {
      // Patch the row in place so the table re-renders without refetch.
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === res.user_id
              ? { ...p, gps_latitude: res.gps_latitude, gps_longitude: res.gps_longitude }
              : p,
          ) ?? [],
      );
      toast.success("GPS location saved.");
    },
    onError: () => {
      toast.error("Couldn't save the GPS location.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

/** Clear a pharmacy's admin GPS coordinates back to NULL. */
export function useClearGpsLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminApi.clearGpsLocation(userId),
    onSuccess: (res) => {
      queryClient.setQueryData<PharmacyAdmin[]>(
        keys.admin.pharmacies(),
        (old) =>
          old?.map((p) =>
            p.user_id === res.user_id
              ? { ...p, gps_latitude: null, gps_longitude: null }
              : p,
          ) ?? [],
      );
      toast.success("GPS location cleared.");
    },
    onError: () => {
      toast.error("Couldn't clear the GPS location.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.pharmacies() });
    },
  });
}

/* ----------------------------------- client-side search filter */

/**
 * Client-side text search helper for audit logs and user lists already loaded.
 * Returns items matching the search term across key fields.
 */
export function useClientFilter<T>(items: T[] | undefined, searchTerm: string, ...fields: (keyof T)[]) {
  const trimmed = searchTerm.trim();
  return items?.filter((item) => {
    if (!trimmed) return true;
    const lower = trimmed.toLowerCase();
    return fields.some((field) => {
      const val = item[field];
      return val != null && String(val).toLowerCase().includes(lower);
    });
  }) ?? [];
}

/** Local pagination state hook. */
export function usePagination(defaultPageSize = 50) {
  const [page, setPage] = useState(0);
  const pageSize = defaultPageSize;

  const next = useCallback(() => setPage((p) => p + 1), []);
  const prev = useCallback(() => setPage((p) => Math.max(0, p - 1)), []);
  const reset = useCallback(() => setPage(0), []);

  return { page, pageSize, offset: page * pageSize, next, prev, reset, setPage };
}

/* ------------------------------------------------------- photo preview */

export function useAdminPhotosPreview(params?: {
  scope?: string;
  offset?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: keys.admin.photosPreview(params ?? { scope: "stale", offset: 0, limit: 100 }),
    queryFn: () => adminPhotosApi.preview(params),
  });
}
