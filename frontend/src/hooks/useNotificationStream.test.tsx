import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { tokenStore } from "@/auth/tokenStore";
import { sessionExpiry } from "@/auth/sessionExpiry";
import { useNotificationStream } from "@/hooks/useNotificationStream";
import type { AuthUser } from "@/types/domain";

/**
 * useNotificationStream (F7) — the bridge that consumes the backend SSE
 * channel. These tests cover the three responsibilities that have to
 * keep working when the transport changes from EventSource to a
 * fetch+ReadableStream polyfill:
 *
 *  1. The token is sent in the Authorization header — never in the URL.
 *  2. A `notification` SSE frame updates the React Query caches and toasts.
 *  3. An `auth_expired` frame clears the session and triggers the
 *     session-expired dialog (matching the EventSource behaviour).
 *
 * The hook owns the SseClientHandle via a `useRef`, so we can't observe
 * the `addEventListener` registrations directly. Instead we stub
 * `openSseStream` to return a handle whose listener map we can drive
 * from the test.
 */

const openSseStreamSpy = vi.fn();

vi.mock("@/lib/sseClient", () => ({
  openSseStream: (...args: unknown[]) => openSseStreamSpy(...args),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/sound", () => ({
  playNotificationSound: vi.fn(),
}));

interface FakeHandle {
  events: Map<string, Set<(ev: { type: string; data: string }) => void>>;
  closed: boolean;
  donePromise: Promise<void>;
  addEventListener: SseClientHandle["addEventListener"];
  removeEventListener: SseClientHandle["removeEventListener"];
  close: SseClientHandle["close"];
  done: SseClientHandle["done"];
}

// Imported for type only — the actual openSseStream is the spy above.
import type { SseClientHandle } from "@/lib/sseClient";

function makeFakeHandle(): FakeHandle {
  const events = new Map<string, Set<(ev: { type: string; data: string }) => void>>();
  let resolveDone: () => void = () => undefined;
  const donePromise = new Promise<void>((res) => {
    resolveDone = res;
  });
  const handle: FakeHandle = {
    events,
    closed: false,
    donePromise,
    addEventListener(type, cb) {
      let set = events.get(type);
      if (!set) {
        set = new Set();
        events.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener(type, cb) {
      events.get(type)?.delete(cb);
    },
    close() {
      handle.closed = true;
      resolveDone();
    },
    done: donePromise,
  };
  // `done` is a getter so external code can read it.
  Object.defineProperty(handle, "done", {
    get() {
      return donePromise;
    },
  });
  return handle;
}

function emit(handle: FakeHandle, type: string, data: string): void {
  const set = handle.events.get(type);
  if (!set) return;
  for (const cb of Array.from(set)) cb({ type, data });
}

const mockUser: AuthUser = {
  id: "u-1",
  phone: "0900000001",
  role: "patient",
  status: "active",
  name: "Test User",
  token: "test-token-abc",
  created_at: "2026-01-01T00:00:00Z",
};

function wrapper(client: QueryClient, user: AuthUser | null = mockUser) {
  // We mock the @/auth module so the hook gets our user without spinning
  // up the full AuthProvider. This keeps the test focused on the SSE
  // bridge behaviour.
  void user; // not used — vi.mock below is the actual surface
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

let currentMockUser: AuthUser | null = mockUser;

vi.mock("@/auth", () => ({
  useAuth: () => ({
    user: currentMockUser,
    role: currentMockUser?.role,
    status: currentMockUser?.status,
  }),
}));

describe("useNotificationStream (F7 SSE hardening)", () => {
  let handle: FakeHandle;

  beforeEach(() => {
    currentMockUser = mockUser;
    handle = makeFakeHandle();
    openSseStreamSpy.mockReset();
    openSseStreamSpy.mockReturnValue(handle);
    tokenStore.set("test-token-abc");
  });

  afterEach(() => {
    tokenStore.clear();
    sessionExpiry._resetForTests();
  });

  it("opens the SSE stream with the token in the Authorization header (no query string)", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });

    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalledTimes(1));
    const [url, init] = openSseStreamSpy.mock.calls[0]!;
    expect(String(url)).toContain("/notifications/stream");
    expect(String(url)).not.toContain("?token=");
    expect(String(url)).not.toContain("test-token-abc");
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: "Bearer test-token-abc",
    });
    unmount();
  });

  it("does not connect when there is no user", () => {
    currentMockUser = null;
    tokenStore.clear();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    expect(openSseStreamSpy).not.toHaveBeenCalled();
    unmount();
  });

  it("on `notification` event: increments unread count, prepends to list, invalidates related caches", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Seed the unread-count + a list page so we can observe updates.
    client.setQueryData(keys.notifications.unreadCount(), { unread_count: 2 });
    client.setQueryData(keys.notifications.list(15, 0), [
      { id: "n-1", type: "x", title: "old", message: "old msg", is_read: false, created_at: "2026-01-01T00:00:00Z" },
    ]);

    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    const payload = JSON.stringify({
      type: "notification",
      payload: {
        id: "n-2",
        type: "new_request",
        title: "New request",
        message: "Pharmacy responded",
        is_read: false,
        created_at: "2026-06-01T00:00:00Z",
      },
    });

    act(() => {
      emit(handle, "notification", payload);
    });

    await waitFor(() => {
      expect(client.getQueryData(keys.notifications.unreadCount())).toEqual({
        unread_count: 3,
      });
    });

    const list = client.getQueryData<unknown[]>(keys.notifications.list(15, 0))!;
    expect(list).toHaveLength(2);
    expect((list[0] as { id: string }).id).toBe("n-2");
    unmount();
  });

  it("on `auth_expired` event: clears the token and triggers the session-expired dialog", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    const sub = vi.fn();
    const unsub = sessionExpiry.subscribe(sub);

    act(() => {
      emit(handle, "auth_expired", JSON.stringify({ type: "auth_expired", payload: { reason: "token_version" } }));
    });

    await waitFor(() => {
      expect(tokenStore.get()).toBeNull();
    });
    expect(sub).toHaveBeenCalledTimes(1);
    // Close was called on the handle so the post-handshake fetcher can't leak.
    expect(handle.closed).toBe(true);
    unsub();
    unmount();
  });

  it("closes the stream when the token is cleared (logout)", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    act(() => {
      tokenStore.clear();
    });

    expect(handle.closed).toBe(true);
    unmount();
  });
});
