import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { HttpError } from "@/api/client";
import { useMarkAllRead, useMarkRead } from "@/hooks/useNotifications";
import type { NotificationRead } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    notificationsApi: {
      ...actual.notificationsApi,
      markRead: vi.fn(),
      markAllRead: vi.fn(),
    },
  };
});

import { notificationsApi } from "@/api";

function makeNotification(overrides: Partial<NotificationRead> = {}): NotificationRead {
  return {
    id: overrides.id ?? "n-1",
    type: overrides.type ?? "new_request",
    title: overrides.title ?? "New request",
    message: overrides.message ?? "You have a new request",
    is_read: overrides.is_read ?? false,
    created_at: overrides.created_at ?? new Date(Date.now() - 60_000).toISOString(),
  };
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

/**
 * useMarkRead (Phase 18 — mark-read on hover). The hook optimistically:
 *   1. flips `is_read` in every LIST-shaped cached entry (skips other shapes
 *      under the same prefix — historically this corrupted
 *      `{ unread_count: number }` into a `NotificationRead[]`),
 *   2. decrements `keys.notifications.unreadCount()` (clamped at 0),
 * then invalidates both prefixes on settle.
 */
describe("useMarkRead", () => {
  beforeEach(() => {
    vi.mocked(notificationsApi.markRead).mockReset();
  });

  it("flips is_read on a cached list AND decrements the unread-count payload", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    // Seed two list-shaped caches (e.g. dashboard list and bell list) plus
    // the unread-count payload — all live under the `["notifications"]` prefix.
    // BOTH lists contain a notification with id="n-A" so the optimistic flip
    // matches in each. (A previous version had listB id="n-B" which made
    // the flip a no-op there and the test failed for the right reason.)
    const listA = [makeNotification({ id: "n-A", is_read: false })];
    const listB = [makeNotification({ id: "n-A", is_read: false })];
    client.setQueryData(keys.notifications.list(25, 0), listA);
    client.setQueryData(keys.notifications.list(15, 0), listB);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 5 });

    const [firstA] = listA;
    vi.mocked(notificationsApi.markRead).mockResolvedValueOnce({
      ...firstA!,
      is_read: true,
    });

    const { result } = renderHook(() => useMarkRead(), { wrapper: wrapper(client) });

    await result.current.mutateAsync("n-A");

    // Both lists flipped synchronously by the optimistic updater.
    expect(
      client.getQueryData<NotificationRead[]>(keys.notifications.list(25, 0))?.[0]
        ?.is_read,
    ).toBe(true);
    expect(
      client.getQueryData<NotificationRead[]>(keys.notifications.list(15, 0))?.[0]
        ?.is_read,
    ).toBe(true);

    // Unread-count decremented but NOT corrupted into an array.
    expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
      unread_count: 4,
    });
  });

  it("clamps the unread-count decrement at 0 (never goes negative)", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(keys.notifications.list(15, 0), [
      makeNotification({ id: "n-x", is_read: false }),
    ]);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 0 });

    vi.mocked(notificationsApi.markRead).mockResolvedValueOnce({
      ...makeNotification({ id: "n-x" }),
      is_read: true,
    });

    const { result } = renderHook(() => useMarkRead(), { wrapper: wrapper(client) });
    await result.current.mutateAsync("n-x");

    expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
      unread_count: 0,
    });
  });

  it("rolls back BOTH the list flip and the unread-count decrement on 404", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const original = [makeNotification({ id: "n-roll", is_read: false })];
    client.setQueryData(keys.notifications.list(15, 0), original);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 3 });

    vi.mocked(notificationsApi.markRead).mockRejectedValueOnce(
      new HttpError("Notification not found.", { status: 404 }),
    );

    const { result } = renderHook(() => useMarkRead(), { wrapper: wrapper(client) });

    await result.current
      .mutateAsync("n-roll")
      .catch(() => undefined);

    await waitFor(() => {
      expect(
        client.getQueryData<NotificationRead[]>(keys.notifications.list(15, 0))?.[0]
          ?.is_read,
      ).toBe(false);
      expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
        unread_count: 3,
      });
    });
  });
});

/**
 * useMarkAllRead — the bulk optimistic flip (bell "Mark all read").
 * Mirrors the shape-guards used by useMarkRead: only LIST-shaped caches
 * under `keys.notifications.all` are mutated as arrays; the `{ unread_count }`
 * payload is zeroed separately.
 */
describe("useMarkAllRead", () => {
  beforeEach(() => {
    vi.mocked(notificationsApi.markAllRead).mockReset();
  });

  it("flips every unread item in every LIST-shaped cache AND zeroes the unread-count", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const listA = [
      makeNotification({ id: "n-1", is_read: false }),
      makeNotification({ id: "n-2", is_read: true }),
    ];
    const listB = [makeNotification({ id: "n-3", is_read: false })];
    client.setQueryData(keys.notifications.list(15, 0), listA);
    client.setQueryData(keys.notifications.list(5, 0), listB);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 5 });

    vi.mocked(notificationsApi.markAllRead).mockResolvedValueOnce({
      updated_count: 2,
    });

    const { result } = renderHook(() => useMarkAllRead(), { wrapper: wrapper(client) });
    await result.current.mutateAsync();

    const a = client.getQueryData<NotificationRead[]>(keys.notifications.list(15, 0))!;
    expect(a.find((n) => n.id === "n-1")?.is_read).toBe(true);
    expect(a.find((n) => n.id === "n-2")?.is_read).toBe(true);

    const b = client.getQueryData<NotificationRead[]>(keys.notifications.list(5, 0))!;
    expect(b[0]?.is_read).toBe(true);

    expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
      unread_count: 0,
    });
  });

  it("leaves lists alone when there are no unread items (zero-state seed)", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const allRead = [
      makeNotification({ id: "n-1", is_read: true }),
      makeNotification({ id: "n-2", is_read: true }),
    ];
    const snapshot = allRead.map((n) => ({ ...n }));
    client.setQueryData(keys.notifications.list(15, 0), allRead);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 0 });

    vi.mocked(notificationsApi.markAllRead).mockResolvedValueOnce({
      updated_count: 0,
    });

    const { result } = renderHook(() => useMarkAllRead(), { wrapper: wrapper(client) });
    await result.current.mutateAsync();

    const after = client.getQueryData<NotificationRead[]>(keys.notifications.list(15, 0))!;
    expect(after).toEqual(snapshot);
    expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
      unread_count: 0,
    });
  });

  it("rolls BOTH the list flips and the unread-count zero on error", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const list = [
      makeNotification({ id: "n-r1", is_read: false }),
      makeNotification({ id: "n-r2", is_read: false }),
    ];
    const listSnapshot = list.map((n) => ({ ...n }));
    client.setQueryData(keys.notifications.list(15, 0), list);
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 4 });

    vi.mocked(notificationsApi.markAllRead).mockRejectedValueOnce(
      new HttpError("Server error.", { status: 500 }),
    );

    const { result } = renderHook(() => useMarkAllRead(), { wrapper: wrapper(client) });

    await result.current.mutateAsync().catch(() => undefined);

    await waitFor(() => {
      const after = client.getQueryData<NotificationRead[]>(keys.notifications.list(15, 0))!;
      expect(after).toEqual(listSnapshot);
      expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
        unread_count: 4,
      });
    });
  });
});