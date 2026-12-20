/**
 * Cross-tab integration test: mutation on Tab A → BroadcastChannel →
 * useCrossTabInvalidator → invalidateQueries on Tab B.
 *
 * Simulates two separate QueryClient instances (one per tab) with a same-process
 * BroadcastChannel stub that fans out messages between them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { useCrossTabInvalidator, __resetChannelForTests } from "@/lib/crossTab";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    requestsApi: { ...actual.requestsApi },
    responsesApi: {
      ...actual.responsesApi,
      accept: vi.fn(),
    },
  };
});

import { useAcceptResponse } from "@/hooks/usePatientRequests";
import { responsesApi } from "@/api";

/** Same-process BroadcastChannel stub — messages fan out across ALL instances,
 * including self (the listener never re-emits so there's no loop risk).
 * We do NOT skip `this` because both consumers (`bus.emit` and
 * `useCrossTabInvalidator`) call `getChannel` which returns the same module-
 * scoped singleton; the real browser would create separate objects per tab. */
type Listener = (event: MessageEvent<unknown>) => void;
class TestBroadcastChannel {
  static instances: TestBroadcastChannel[] = [];
  name: string;
  private listeners = new Set<Listener>();
  constructor(name: string) {
    this.name = name;
    TestBroadcastChannel.instances.push(this);
  }
  postMessage(data: unknown): void {
    for (const inst of TestBroadcastChannel.instances) {
      if (inst.name !== this.name) continue;
      for (const l of inst.listeners) l({ data } as MessageEvent<unknown>);
    }
  }
  addEventListener(_type: "message", listener: Listener): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "message", listener: Listener): void {
    this.listeners.delete(listener);
  }
  close(): void {
    const idx = TestBroadcastChannel.instances.indexOf(this);
    if (idx >= 0) TestBroadcastChannel.instances.splice(idx, 1);
    this.listeners.clear();
  }
}

function makeWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("cross-tab integration: Tab A → bus → Tab B", () => {
  beforeEach(() => {
    vi.stubGlobal("BroadcastChannel", TestBroadcastChannel);
    TestBroadcastChannel.instances = [];
    __resetChannelForTests();
    vi.mocked(responsesApi.accept).mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetChannelForTests();
  });

  it("Tab A accept-response mutation triggers Tab B's QueryClient invalidation", async () => {
    const clientA = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const clientB = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    // Mount the cross-tab listener on Tab B.
    renderHook(() => useCrossTabInvalidator(clientB), { wrapper: makeWrapper(clientB) });

    const invalidateSpy = vi.spyOn(clientB, "invalidateQueries");

    // Seed Tab A with a request so useAcceptResponse runs fully.
    clientA.setQueryData(keys.requests.detail("r-int"), {
      id: "r-int",
      patient_id: "p-1",
      image_path: "x.jpg",
      description: "Test",
      status: "active",
      expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      extension_count: 0,
      accepted_response_id: null,
      created_at: new Date().toISOString(),
    });
    clientA.setQueryData(keys.requests.responses("r-int"), []);

    vi.mocked(responsesApi.accept).mockResolvedValueOnce({
      request_id: "r-int",
      response_id: "resp-int",
      status: "pending_fulfillment",
    });

    const { result } = renderHook(() => useAcceptResponse(), { wrapper: makeWrapper(clientA) });

    await act(async () => {
      await result.current.mutateAsync({ responseId: "resp-int", requestId: "r-int" });
    });

    // Tab B must have received invalidation calls for each key that
    // broadcastRequestChange emitted. With a requestId, that's 7 keys.
    expect(invalidateSpy).toHaveBeenCalledTimes(7);
    const allKeysCalled = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(allKeysCalled).toContainEqual(keys.requests.all);
    expect(allKeysCalled).toContainEqual(keys.analytics.pharmacist());
    expect(allKeysCalled).toContainEqual(keys.responses.pharmacistHistory());
    expect(allKeysCalled).toContainEqual(keys.notifications.unreadCount());
    expect(allKeysCalled).toContainEqual(keys.notifications.all);
    expect(allKeysCalled).toContainEqual(keys.requests.detail("r-int"));
    expect(allKeysCalled).toContainEqual(keys.requests.responses("r-int"));

    clientA.clear();
    clientB.clear();
  });

  it("Tab B is NOT invalidated when the mutation fails", async () => {
    const clientA = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const clientB = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    renderHook(() => useCrossTabInvalidator(clientB), { wrapper: makeWrapper(clientB) });
    const invalidateSpy = vi.spyOn(clientB, "invalidateQueries");

    vi.mocked(responsesApi.accept).mockRejectedValueOnce(new Error("Server error"));

    const { result } = renderHook(() => useAcceptResponse(), { wrapper: makeWrapper(clientA) });
    await act(async () => {
      try {
        await result.current.mutateAsync({ responseId: "resp-int", requestId: "r-int" });
      } catch {
        // expected
      }
    });

    // No broadcast means no invalidation on Tab B.
    expect(invalidateSpy).not.toHaveBeenCalled();

    clientA.clear();
    clientB.clear();
  });
});
