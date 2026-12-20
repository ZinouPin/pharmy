import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { tokenStore } from "@/auth/tokenStore";
import { sessionExpiry } from "@/auth/sessionExpiry";
import { useNotificationStream } from "@/hooks/useNotificationStream";
import { useRequestResponses } from "@/hooks/usePatientRequests";
import type { AuthUser } from "@/types/domain";
import { toast } from "sonner";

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

const { mockMyRequestResponses, mockRequestDetail } = vi.hoisted(() => ({
  mockMyRequestResponses: vi.fn(),
  mockRequestDetail: vi.fn(),
}));

// The SSE hook only invalidates; the actual refetch goes through these
// API modules. Mocking them lets the targeted-invalidation tests observe
// end-to-end cache sync (frame → invalidate → refetch → fresh data).
vi.mock("@/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/api")>();
  return {
    ...mod,
    responsesApi: {
      ...mod.responsesApi,
      myRequestResponses: (...args: unknown[]) => mockMyRequestResponses(...args),
    },
    requestsApi: {
      ...mod.requestsApi,
      detail: (...args: unknown[]) => mockRequestDetail(...args),
    },
  };
});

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

// Targeted frames carry real UUIDs (the asRequestId guard rejects anything else).
const REQ_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const REQ_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";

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
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    // Default API stubs so no test can touch the network if a refetch fires.
    mockMyRequestResponses.mockReset();
    mockRequestDetail.mockReset();
    mockMyRequestResponses.mockResolvedValue({ responses: [] });
    mockRequestDetail.mockResolvedValue({ id: REQ_A, status: "active" });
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
    // Seed the request caches we expect the SSE invalidation to cascade to.
    // Without `exact: false` on `keys.requests.all`, these would NOT be
    // marked invalidated (default `exact: true` matches the literal key
    // ["requests"] which doesn't exist in the cache).
    client.setQueryData(keys.requests.mine(), []);
    client.setQueryData(keys.requests.detail("abc-123"), {});
    client.setQueryData(keys.requests.responses("abc-123"), []);

    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    const payload = JSON.stringify({
      type: "notification",
      payload: {
        id: "n-2",
        type: "response_received",
        title: "Medication Available",
        message: "A pharmacy responded YES to your request.",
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

    // Regression pin: the SSE notification must invalidate the request
    // caches with `exact: false` so the prefix `keys.requests.all` cascades
    // to every `["requests", *]` query. The default `exact: true` is a
    // silent no-op (no query is registered under the literal key
    // ["requests"]) and is the reason the patient list/detail felt stale
    // until the 15s polling safety net fired.
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: keys.requests.all,
      exact: false,
    });
    // And the cascade must reach the seeded child queries.
    await waitFor(() => {
      expect(client.getQueryState(keys.requests.mine())?.isInvalidated).toBe(true);
    });
    expect(client.getQueryState(keys.requests.detail("abc-123"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(keys.requests.responses("abc-123"))?.isInvalidated).toBe(true);

    unmount();
  });

  it("on targeted `response_received`: invalidates exactly that request's keys, not the whole cache", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Two requests cached; only A is affected by the frame.
    client.setQueryData(keys.requests.detail(REQ_A), { id: REQ_A });
    client.setQueryData(keys.requests.responses(REQ_A), { responses: [] });
    client.setQueryData(keys.requests.detail(REQ_B), { id: REQ_B });
    client.setQueryData(keys.requests.responses(REQ_B), { responses: [] });

    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    act(() => {
      emit(handle, "notification", JSON.stringify({
        type: "notification",
        payload: {
          id: "n-9",
          type: "response_received",
          title: "Medication Available",
          message: "A pharmacy responded YES to your request.",
          is_read: false,
          created_at: "2026-06-01T00:00:00Z",
          data: { request_id: REQ_A },
        },
      }));
    });

    // Exact keys for A are invalidated…
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: keys.requests.detail(REQ_A),
      });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: keys.requests.responses(REQ_A),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: keys.requests.mine() });
    // …the broad prefix is NOT used when the frame carries a request id…
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: keys.requests.all,
      exact: false,
    });
    // …and B's queries are never touched.
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: keys.requests.detail(REQ_B),
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: keys.requests.responses(REQ_B),
    });
    expect(client.getQueryState(keys.requests.detail(REQ_B))?.isInvalidated).not.toBe(true);
    expect(client.getQueryState(keys.requests.responses(REQ_B))?.isInvalidated).not.toBe(true);

    unmount();
  });

  it("malformed data.request_id falls back to the broad prefix invalidation", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    const { unmount } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());

    act(() => {
      emit(handle, "notification", JSON.stringify({
        type: "notification",
        payload: {
          id: "n-10",
          type: "response_received",
          title: "Medication Available",
          message: "A pharmacy responded YES to your request.",
          is_read: false,
          created_at: "2026-06-01T00:00:00Z",
          data: { request_id: "not-a-uuid" },
        },
      }));
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: keys.requests.all,
        exact: false,
      });
    });
    unmount();
  });

  it("duplicate frames collapse: server truth refetch, no duplicate rows", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const serverResponses = {
      responses: [
        { id: "resp-1", response_status: "YES", created_at: "2026-06-01T00:00:00Z" },
      ],
    };
    mockMyRequestResponses.mockReset();
    mockMyRequestResponses.mockResolvedValue(serverResponses);
    mockRequestDetail.mockReset();
    mockRequestDetail.mockResolvedValue({ id: REQ_A, status: "active" });

    // Active observers, like the open detail page (responses + detail).
    const { unmount: unmountStream } = renderHook(() => useNotificationStream(), {
      wrapper: wrapper(client),
    });
    const { unmount: unmountQuery } = renderHook(() => useRequestResponses(REQ_A), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());
    await waitFor(() => expect(mockMyRequestResponses).toHaveBeenCalled());

    const frame = JSON.stringify({
      type: "notification",
      payload: {
        id: "n-11",
        type: "response_received",
        title: "Medication Available",
        message: "A pharmacy responded YES to your request.",
        is_read: false,
        created_at: "2026-06-01T00:00:00Z",
        data: { request_id: REQ_A },
      },
    });
    act(() => {
      emit(handle, "notification", frame);
    });
    act(() => {
      emit(handle, "notification", frame);
    });

    // Both frames invalidate; every refetch resolves to the same single
    // server row — no duplicate cards can materialise.
    await waitFor(() => {
      expect(mockMyRequestResponses.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    await waitFor(() => {
      const data = client.getQueryData<{ responses: { id: string }[] }>(
        keys.requests.responses(REQ_A),
      );
      expect(data?.responses).toHaveLength(1);
    });

    unmountQuery();
    unmountStream();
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

  describe("SSE reconnect + gap toast", () => {
    it("reconnects when the stream drops after a successful connection", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = renderHook(() => useNotificationStream(), {
        wrapper: wrapper(client),
      });
      await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalledTimes(1));

      // Simulate a successful connection
      act(() => {
        emit(handle, "connected", JSON.stringify({ type: "connected" }));
      });

      // The spy should return a new handle on reconnect
      const secondHandle = makeFakeHandle();
      openSseStreamSpy.mockReturnValue(secondHandle);

      // Close the handle to trigger done.finally → scheduleReconnect
      act(() => {
        handle.close();
      });

      // Wait for the backoff delay (~1–2s) + reconnect
      await waitFor(
        () => {
          expect(openSseStreamSpy).toHaveBeenCalledTimes(2);
        },
        { timeout: 5000 },
      );
      expect(secondHandle.closed).toBe(false);
      unmount();
    });

    it("does not reconnect if the stream never connected", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = renderHook(() => useNotificationStream(), {
        wrapper: wrapper(client),
      });
      await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalledTimes(1));

      // Close without ever sending 'connected' — hadConnectedRef is false
      act(() => {
        handle.close();
      });

      // Give it time — should NOT reconnect
      await new Promise((r) => setTimeout(r, 100));
      expect(openSseStreamSpy).toHaveBeenCalledTimes(1);
      unmount();
    });

    it("shows 'while you were away' toast when notifications arrived during disconnect", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = renderHook(() => useNotificationStream(), {
        wrapper: wrapper(client),
      });
      await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalledTimes(1));

      // First, establish a successful connection
      act(() => {
        emit(handle, "connected", JSON.stringify({ type: "connected" }));
      });

      // Seed the notification cache with items newer than the "last seen" timestamp
      const futureTime = Date.now() + 100_000;
      const pastTime = Date.now() - 100_000;
      client.setQueryData(keys.notifications.list(15, 0), [
        {
          id: "n-gap",
          type: "new_request",
          title: "Missed",
          message: "Arrived while away",
          is_read: false,
          created_at: new Date(futureTime).toISOString(),
        },
        {
          id: "n-old",
          type: "new_request",
          title: "Old",
          message: "Already seen",
          is_read: false,
          created_at: new Date(pastTime).toISOString(),
        },
      ]);

      // First notification updates lastSeenRef to the notification's timestamp
      act(() => {
        emit(
          handle,
          "notification",
          JSON.stringify({
            type: "notification",
            payload: {
              id: "n-seen",
              type: "new_request",
              title: "Seen",
              message: "This one was seen",
              is_read: false,
              created_at: new Date(pastTime).toISOString(),
            },
          }),
        );
      });

      // Simulate disconnect + reconnect
      const secondHandle = makeFakeHandle();
      openSseStreamSpy.mockReturnValue(secondHandle);
      act(() => {
        handle.close();
      });

      await waitFor(
        () => {
          expect(openSseStreamSpy).toHaveBeenCalledTimes(2);
        },
        { timeout: 5000 },
      );

      // Fire 'connected' on the new handle — should trigger gap count
      const toastSuccess = (await import("sonner")).toast.success;
      act(() => {
        emit(secondHandle, "connected", JSON.stringify({ type: "connected" }));
      });

      // The toast should have been called with the gap-count message
      await waitFor(() => {
        expect(toastSuccess).toHaveBeenCalledWith(
          "1 new notification while you were away",
        );
      });
      unmount();
    });

    it("does not show gap toast on first-ever connect (lastSeenRef is 0)", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = renderHook(() => useNotificationStream(), {
        wrapper: wrapper(client),
      });

      await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());
      const toastSuccess = (await import("sonner")).toast.success;

      // Fire connected without any prior notification (lastSeenRef stays 0)
      act(() => {
        emit(handle, "connected", JSON.stringify({ type: "connected" }));
      });

      // Small delay to let the hook process the event
      await new Promise((r) => setTimeout(r, 50));
      expect(toastSuccess).not.toHaveBeenCalledWith(
        expect.stringContaining("new notification"),
      );
      unmount();
    });
  });
});
