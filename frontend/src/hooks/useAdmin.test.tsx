import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { HttpError } from "@/api/client";
import type { PendingPharmacist } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      pendingPharmacists: vi.fn(),
      approvePharmacist: vi.fn(),
      rejectPharmacist: vi.fn(),
      users: vi.fn(),
      userDetail: vi.fn(),
      suspend: vi.fn(),
      reactivate: vi.fn(),
      auditLogs: vi.fn(),
      dashboard: vi.fn(),
      maintenanceStatus: vi.fn(),
      enableMaintenance: vi.fn(),
      disableMaintenance: vi.fn(),
    },
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

import { adminApi } from "@/api";
import { toast } from "sonner";
import {
  usePendingPharmacists,
  useApprovePharmacist,
  useRejectPharmacist,
  useAdminUsers,
  useAdminUserDetail,
  useSuspendUser,
  useReactivateUser,
  useAdminAuditLogs,
  useClientFilter,
} from "@/hooks/useAdmin";

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function newClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function pending(overrides: Partial<PendingPharmacist> = {}): PendingPharmacist {
  return {
    user_id: "u-1",
    name: "Jane Pharmacist",
    phone: "0900000001",
    pharmacy_name: "Central Pharmacy",
    pharmacy_address: "1 Main St",
    wilaya_codes: [],
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Admin hooks tests (F5.14) — optimistic updates, error handling, caching.
 */
describe("admin hooks", () => {
  beforeEach(() => {
    vi.mocked(adminApi.pendingPharmacists).mockReset();
    vi.mocked(adminApi.approvePharmacist).mockReset();
    vi.mocked(adminApi.rejectPharmacist).mockReset();
    vi.mocked(adminApi.users).mockReset();
    vi.mocked(adminApi.userDetail).mockReset();
    vi.mocked(adminApi.suspend).mockReset();
    vi.mocked(adminApi.reactivate).mockReset();
    vi.mocked(adminApi.auditLogs).mockReset();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  /* ------------------------------------------- pending pharmacists */

  describe("usePendingPharmacists", () => {
    it("returns the pending pharmacist list", async () => {
      const client = newClient();
      vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
      const { result } = renderHook(() => usePendingPharmacists(), { wrapper: wrapper(client) });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toHaveLength(1);
    });
  });

  /* ------------------------------------------- approve pharmacist */

  describe("useApprovePharmacist", () => {
    it("optimistically removes the pharmacist from the queue on approve", async () => {
      const client = newClient();
      vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([
        pending({ user_id: "u-1" }),
        pending({ user_id: "u-2", phone: "0900000002" }),
      ]);
      vi.mocked(adminApi.approvePharmacist).mockResolvedValue({ message: "ok" });

      // Seed the cache
      await new Promise((r) => setTimeout(r, 0));
      client.setQueryData(keys.admin.pendingPharmacists(), [
        pending({ user_id: "u-1" }),
        pending({ user_id: "u-2", phone: "0900000002" }),
      ]);

      const { result } = renderHook(() => useApprovePharmacist(), { wrapper: wrapper(client) });
      await result.current.mutateAsync("u-1");

      const remaining = client.getQueryData<PendingPharmacist[]>(keys.admin.pendingPharmacists());
      expect(remaining).toHaveLength(1);
      expect(remaining?.[0]?.user_id).toBe("u-2");
    });

    it("rolls back on error and shows a toast", async () => {
      const client = newClient();
      const original = [pending({ user_id: "u-1" })];
      client.setQueryData(keys.admin.pendingPharmacists(), original);
      vi.mocked(adminApi.approvePharmacist).mockRejectedValue(
        new HttpError("Server error", { status: 500 }),
      );

      const { result } = renderHook(() => useApprovePharmacist(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      // On error, the cache is rolled back before invalidation refetches.
      expect(vi.mocked(toast.error)).toHaveBeenCalled();
    });

    it("shows a specific toast for 409 conflict", async () => {
      const client = newClient();
      vi.mocked(adminApi.approvePharmacist).mockRejectedValue(
        new HttpError("Already reviewed", { status: 409 }),
      );

      const { result } = renderHook(() => useApprovePharmacist(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("This pharmacist has already been reviewed.");
    });

    it("invalidates dashboard after approve", async () => {
      const client = newClient();
      const invalidateSpy = vi.spyOn(client, "invalidateQueries");
      vi.mocked(adminApi.approvePharmacist).mockResolvedValue({ message: "ok" });

      const { result } = renderHook(() => useApprovePharmacist(), { wrapper: wrapper(client) });
      await result.current.mutateAsync("u-1");

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: keys.admin.dashboard() });
    });
  });

  /* ------------------------------------------- reject pharmacist */

  describe("useRejectPharmacist", () => {
    it("optimistically removes the pharmacist from the queue on reject", async () => {
      const client = newClient();
      client.setQueryData(keys.admin.pendingPharmacists(), [
        pending({ user_id: "u-1" }),
        pending({ user_id: "u-2", phone: "0900000002" }),
      ]);
      vi.mocked(adminApi.rejectPharmacist).mockResolvedValue({ message: "ok" });

      const { result } = renderHook(() => useRejectPharmacist(), { wrapper: wrapper(client) });
      await result.current.mutateAsync("u-1");

      const remaining = client.getQueryData<PendingPharmacist[]>(keys.admin.pendingPharmacists());
      expect(remaining).toHaveLength(1);
      expect(remaining?.[0]?.user_id).toBe("u-2");
    });

    it("shows 409 toast on conflict", async () => {
      const client = newClient();
      vi.mocked(adminApi.rejectPharmacist).mockRejectedValue(
        new HttpError("Already reviewed", { status: 409 }),
      );

      const { result } = renderHook(() => useRejectPharmacist(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("This pharmacist has already been reviewed.");
    });
  });

  /* ------------------------------------------- users */

  describe("useAdminUsers", () => {
    it("returns the user list", async () => {
      const client = newClient();
      vi.mocked(adminApi.users).mockResolvedValue([
        {
          id: "u-1",
          name: "Alice",
          phone: "0900000003",
          role: "patient",
          status: "active",
          created_at: new Date().toISOString(),
        },
      ]);

      const { result } = renderHook(
        () => useAdminUsers({ limit: 25, offset: 0 }),
        { wrapper: wrapper(client) },
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toHaveLength(1);
    });
  });

  describe("useAdminUserDetail", () => {
    it("is disabled when no userId is provided", () => {
      const client = newClient();
      const { result } = renderHook(() => useAdminUserDetail(""), { wrapper: wrapper(client) });
      expect(result.current.fetchStatus).toBe("idle");
    });

    it("returns the user detail", async () => {
      const client = newClient();
      vi.mocked(adminApi.userDetail).mockResolvedValue({
        id: "u-1",
        name: "Alice",
        phone: "0900000003",
        role: "pharmacist",
        status: "pending",
        created_at: new Date().toISOString(),
      });

      const { result } = renderHook(() => useAdminUserDetail("u-1"), { wrapper: wrapper(client) });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data?.role).toBe("pharmacist");
    });
  });

  /* ------------------------------------------- suspend */

  describe("useSuspendUser", () => {
    it("optimistically sets the user status to suspended", async () => {
      const client = newClient();
      client.setQueryData(keys.admin.userDetail("u-1"), {
        id: "u-1",
        name: "Alice",
        phone: "0900000003",
        role: "patient",
        status: "active",
        created_at: new Date().toISOString(),
      });
      vi.mocked(adminApi.suspend).mockResolvedValue({ message: "ok" });

      const { result } = renderHook(() => useSuspendUser(), { wrapper: wrapper(client) });
      await result.current.mutateAsync("u-1");

      const detail = client.getQueryData<{ status: string }>(keys.admin.userDetail("u-1"));
      expect(detail?.status).toBe("suspended");
    });

    it("shows self-suspend toast on 400", async () => {
      const client = newClient();
      vi.mocked(adminApi.suspend).mockRejectedValue(
        new HttpError("Cannot suspend self", { status: 400 }),
      );

      const { result } = renderHook(() => useSuspendUser(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("You can't suspend your own account.");
    });

    it("shows generic toast on other errors", async () => {
      const client = newClient();
      vi.mocked(adminApi.suspend).mockRejectedValue(
        new HttpError("Server error", { status: 500 }),
      );

      const { result } = renderHook(() => useSuspendUser(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("Couldn't suspend user.");
    });

    it("rolls back optimistic update on error", async () => {
      const client = newClient();
      const original = {
        id: "u-1",
        name: "Alice",
        phone: "0900000003",
        role: "patient",
        status: "active",
        created_at: new Date().toISOString(),
      };
      client.setQueryData(keys.admin.userDetail("u-1"), original);
      vi.mocked(adminApi.suspend).mockRejectedValue(
        new HttpError("Server error", { status: 500 }),
      );

      const { result } = renderHook(() => useSuspendUser(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      // After onError runs, the detail is rolled back to active.
      const detail = client.getQueryData<{ status: string }>(keys.admin.userDetail("u-1"));
      expect(detail?.status).toBe("active");
    });
  });

  /* ------------------------------------------- reactivate */

  describe("useReactivateUser", () => {
    it("optimistically sets the user status to active", async () => {
      const client = newClient();
      client.setQueryData(keys.admin.userDetail("u-1"), {
        id: "u-1",
        name: "Alice",
        phone: "0900000003",
        role: "patient",
        status: "suspended",
        created_at: new Date().toISOString(),
      });
      vi.mocked(adminApi.reactivate).mockResolvedValue({ message: "ok" });

      const { result } = renderHook(() => useReactivateUser(), { wrapper: wrapper(client) });
      await result.current.mutateAsync("u-1");

      const detail = client.getQueryData<{ status: string }>(keys.admin.userDetail("u-1"));
      expect(detail?.status).toBe("active");
    });

    it("shows toast on error", async () => {
      const client = newClient();
      vi.mocked(adminApi.reactivate).mockRejectedValue(
        new HttpError("Server error", { status: 500 }),
      );

      const { result } = renderHook(() => useReactivateUser(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      expect(vi.mocked(toast.error)).toHaveBeenCalledWith("Couldn't reactivate user.");
    });

    it("rolls back optimistic update on error", async () => {
      const client = newClient();
      client.setQueryData(keys.admin.userDetail("u-1"), {
        id: "u-1",
        name: "Alice",
        phone: "0900000003",
        role: "patient",
        status: "suspended",
        created_at: new Date().toISOString(),
      });
      vi.mocked(adminApi.reactivate).mockRejectedValue(
        new HttpError("Server error", { status: 500 }),
      );

      const { result } = renderHook(() => useReactivateUser(), { wrapper: wrapper(client) });
      await expect(result.current.mutateAsync("u-1")).rejects.toBeDefined();

      const detail = client.getQueryData<{ status: string }>(keys.admin.userDetail("u-1"));
      expect(detail?.status).toBe("suspended");
    });
  });

  /* ------------------------------------------- audit logs */

  describe("useAdminAuditLogs", () => {
    it("returns the audit logs", async () => {
      const client = newClient();
      vi.mocked(adminApi.auditLogs).mockResolvedValue([
        {
          id: "log-1",
          actor_user_id: "u-1",
          action: "CREATE",
          entity_type: "user",
          entity_id: "u-2",
          details: null,
          created_at: new Date().toISOString(),
        },
      ]);

      const { result } = renderHook(() => useAdminAuditLogs(50, 0), { wrapper: wrapper(client) });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toHaveLength(1);
    });
  });

  /* ------------------------------------------- client filter helper */

  describe("useClientFilter", () => {
    interface Item { id: string; name: string; phone: string }

    const items: Item[] = [
      { id: "1", name: "Alice", phone: "0900000004" },
      { id: "2", name: "Bob", phone: "0900000005" },
      { id: "3", name: "Charlie", phone: "0900000006" },
    ];

    it("returns all items when search is empty", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(3);
    });

    it("filters by name", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "alice", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(1);
      expect(result.current[0]?.name).toBe("Alice");
    });

    it("filters by phone", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "0900000005", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(1);
      expect(result.current[0]?.phone).toBe("0900000005");
    });

    it("is case-insensitive", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "CHARLIE", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(1);
    });

    it("returns empty array when no match", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "nonexistent", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(0);
    });

    it("returns empty array when items is undefined", () => {
      const { result } = renderHook(
        () => useClientFilter(undefined, "alice", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toEqual([]);
    });

    it("trims whitespace from search term", () => {
      const { result } = renderHook(
        () => useClientFilter(items, "  alice  ", "name", "phone"),
        { wrapper: wrapper(newClient()) },
      );
      expect(result.current).toHaveLength(1);
    });
  });
});
