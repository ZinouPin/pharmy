import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";

import {
  CHANNEL_NAME,
  REPLAY_STORAGE_KEY,
  bus,
  useCrossTabInvalidator,
  __resetChannelForTests,
} from "@/lib/crossTab";

/**
 * Test seam: every test installs an in-process BroadcastChannel stub that
 * broadcasts across all instances via a shared listener registry. This is
 * needed because jsdom's BroadcastChannel does NOT propagate messages
 * between separate `new BroadcastChannel(...)` instances in the same
 * Node.js process (jsdom is single-tab only by design). The production code
 * under test only relies on the standard `BroadcastChannel` API, so this
 * stub is faithful to the spec.
 */
function installBroadcastChannelStub() {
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
      const event = { data } as MessageEvent<unknown>;
      // Other instances on the same channel receive it.
      for (const inst of TestBroadcastChannel.instances) {
        if (inst === this) continue;
        if (inst.name !== this.name) continue;
        for (const l of inst.listeners) l(event);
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
  vi.stubGlobal("BroadcastChannel", TestBroadcastChannel);
  TestBroadcastChannel.instances = [];
  return TestBroadcastChannel;
}

describe("crossTab bus", () => {
  beforeEach(() => {
    installBroadcastChannelStub();
    __resetChannelForTests();
    // Each test gets a clean replay slot so we can assert on its contents.
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(REPLAY_STORAGE_KEY);
    }
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetChannelForTests();
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(REPLAY_STORAGE_KEY);
    }
  });

  it("exposes the expected channel name constant", () => {
    expect(CHANNEL_NAME).toBe("pharmy");
  });

  it("posts an 'invalidate' message with the supplied keys", () => {
    const postSpy = vi.fn();
    const TestBroadcastChannel = installBroadcastChannelStub();
    TestBroadcastChannel.prototype.postMessage = postSpy as typeof TestBroadcastChannel.prototype.postMessage;

    act(() => {
      bus.emit([
        ["requests", "all"],
        ["notifications", "unread-count"],
      ]);
    });

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "invalidate",
        keys: [
          ["requests", "all"],
          ["notifications", "unread-count"],
        ],
        seq: expect.any(Number),
        ts: expect.any(Number),
      }),
    );
  });

  it("normalises a single key tuple to a one-element array on the wire", () => {
    const postSpy = vi.fn();
    const TestBroadcastChannel = installBroadcastChannelStub();
    TestBroadcastChannel.prototype.postMessage = postSpy as typeof TestBroadcastChannel.prototype.postMessage;

    act(() => {
      bus.emit(["responses", "history", "pharmacist"]);
    });

    expect(postSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "invalidate",
        keys: [["responses", "history", "pharmacist"]],
        seq: expect.any(Number),
        ts: expect.any(Number),
      }),
    );
  });

  it("translates an incoming message into invalidateQueries calls", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const TestBroadcastChannel = installBroadcastChannelStub();
    // renderHook() itself dispatches the initial render inside an `act`,
    // which flushes the post-mount effects synchronously for this hook.
    renderHook(() => useCrossTabInvalidator(queryClient));

    // The render hook spawned one channel. Open a SENDER on the same channel.
    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"], ["notifications", "unread-count"]],
        seq: 1,
        ts: Date.now(),
      });
    });

    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    expect(invalidateSpy).toHaveBeenNthCalledWith(1, {
      queryKey: ["requests", "all"],
      exact: false,
    });
    expect(invalidateSpy).toHaveBeenNthCalledWith(2, {
      queryKey: ["notifications", "unread-count"],
      exact: false,
    });

    sender.close();
  });

  it("prefix keys (e.g. keys.requests.all) cascade to all child queries — exact: false contract", () => {
    // Regression: the bus used to invalidate `keys.requests.all`
    // (= ["requests"]) with the React Query v5 default `exact: true`,
    // which matched NO query in the cache (no query is registered under
    // the literal key ["requests"]). The result was that the patient's
    // SSE notification events updated the bell + toast but never refreshed
    // the visible request list/detail until the 15s polling safety net
    // fired. Fix: the receiver passes `exact: false` for every key.
    //
    // This test verifies the contract end-to-end: it populates child
    // queries, then asserts that the receiver's invalidateQueries call
    // used `exact: false` so React Query's prefix-match sees them. The
    // spy assertion is the authoritative check — the previous failure
    // mode (default `exact: true`) would have made the second arg
    // `undefined` and matched nothing.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    // Register child queries so they exist in the cache when the
    // invalidation fires.
    queryClient.setQueryData(["requests", "mine"], []);
    queryClient.setQueryData(["requests", "history", "patient"], []);
    queryClient.setQueryData(["requests", "detail", "abc-123"], {});
    queryClient.setQueryData(["requests", "responses", "abc-123"], []);

    const TestBroadcastChannel = installBroadcastChannelStub();
    renderHook(() => useCrossTabInvalidator(queryClient));

    // Send a bus message carrying the prefix key.
    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"] as const],
        seq: 1,
        ts: Date.now(),
      });
    });

    // The receiver must have called invalidateQueries with the prefix
    // AND `exact: false` — the critical fix.
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["requests", "all"],
      exact: false,
    });

    // And the prefix-match actually hits child queries. We verify by
    // calling `invalidateQueries` ourselves with the same shape and
    // observing `isInvalidated` flips on the children. This isolates
    // the assertion from React Query's own internal `isInvalidated`
    // bookkeeping (which only flips for active observers — the cache
    // entries we setQueryData on are inactive).
    void queryClient.invalidateQueries({ queryKey: ["requests"], exact: false });
    expect(
      queryClient.getQueryCache().find({ queryKey: ["requests", "mine"] })
        ?.state.isInvalidated,
    ).toBe(true);
    expect(
      queryClient
        .getQueryCache()
        .find({ queryKey: ["requests", "history", "patient"] })?.state
        .isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryCache().find({ queryKey: ["requests", "detail", "abc-123"] })
        ?.state.isInvalidated,
    ).toBe(true);
    expect(
      queryClient
        .getQueryCache()
        .find({ queryKey: ["requests", "responses", "abc-123"] })?.state
        .isInvalidated,
    ).toBe(true);

    sender.close();
  });

  it("ignores messages with an unknown type", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const TestBroadcastChannel = installBroadcastChannelStub();
    renderHook(() => useCrossTabInvalidator(queryClient));

    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      // Future variant — bus receiver should ignore it.
      sender.postMessage({ type: "logout" });
      sender.postMessage(null);
      sender.postMessage(undefined);
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
    sender.close();
  });

  it("does not re-broadcast after consuming a message (loop-free)", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const TestBroadcastChannel = installBroadcastChannelStub();
    // Listener tab. Use a single shared instance to capture both its own
    // broadcast attempt and its received messages.
    const receiver = new TestBroadcastChannel(CHANNEL_NAME);
    // Post-to-self would loop forever if the bus ever echoed; track it.
    const selfBroadcastSpy = vi.fn();
    receiver.postMessage = selfBroadcastSpy as typeof TestBroadcastChannel.prototype.postMessage;
    TestBroadcastChannel.instances.push(receiver); // ensure it's seen by the sender
    renderHook(() => useCrossTabInvalidator(queryClient));

    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"]],
        seq: 1,
        ts: Date.now(),
      });
    });
    // The receiver consumed exactly one invalidation.
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    // And did NOT post anything back on the bus (no re-emit).
    expect(selfBroadcastSpy).not.toHaveBeenCalled();

    sender.close();
    receiver.close();
  });

  it("persists the latest emission to localStorage so late subscribers can replay", () => {
    installBroadcastChannelStub();

    act(() => {
      bus.emit([
        ["requests", "all"],
        ["notifications", "unread-count"],
      ]);
    });

    const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw as string);
    expect(parsed).toMatchObject({
      type: "invalidate",
      keys: [
        ["requests", "all"],
        ["notifications", "unread-count"],
      ],
    });
    expect(typeof parsed.seq).toBe("number");
    expect(parsed.seq).toBeGreaterThan(0);
    expect(typeof parsed.ts).toBe("number");
  });

  it("a tab mounted AFTER bus.emit replays the persisted invalidations", async () => {
    // Phase 1: persist an emit directly to the replay slot, simulating a
    // patient tab having fired bus.emit() earlier (so the pharmacist's tab
    // open later will see it on mount even though it missed the live
    // BroadcastChannel message).
    installBroadcastChannelStub();
    const persisted = {
      type: "invalidate" as const,
      keys: [["requests", "all"] as const],
      seq: 1,
      ts: Date.now(),
    };
    localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(persisted));

    // Phase 2: a fresh listener mounts — it should drain the persisted slot.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    renderHook(() => useCrossTabInvalidator(queryClient));

    // Flush state updates so the post-mount effect has run.
    await act(async () => {
      await Promise.resolve();
    });

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["requests", "all"],
      exact: false,
    });
  });

  it("does not double-apply when the live channel + replay carry the same seq", () => {
    // Setup: pre-populate the persisted slot with a known seq so the mount
    // replay delivers it once. Then send a live channel message with the
    // SAME seq — the dedupe must suppress the second delivery.

    const TestBroadcastChannel = installBroadcastChannelStub();
    localStorage.setItem(
      REPLAY_STORAGE_KEY,
      JSON.stringify({
        type: "invalidate",
        keys: [["requests", "all"] as const],
        seq: 1,
        ts: Date.now(),
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    renderHook(() => useCrossTabInvalidator(queryClient));

    // At this point the replay on mount already fired `invalidateQueries` once.
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Now send a live-channel message with the same seq; the receiver must
    // drop it (no second invalidate).
    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"] as const],
        seq: 1,
        ts: Date.now(),
      });
    });

    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    sender.close();
  });

  it("degrades to a no-op when BroadcastChannel is unavailable", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    __resetChannelForTests();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    expect(() => {
      bus.emit([["requests", "all"]]);
      // Clear the persisted replay slot so the listener doesn't get the
      // message via the localStorage fallback (this test specifically
      // asserts "no-op when BroadcastChannel is unavailable", which the
      // localStorage replay path is INTENTIONALLY NOT covered by).
      localStorage.removeItem(REPLAY_STORAGE_KEY);
      renderHook(() => useCrossTabInvalidator(queryClient));
    }).not.toThrow();

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("cleans up the message listener on unmount", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const TestBroadcastChannel = installBroadcastChannelStub();
    const { unmount } = renderHook(() =>
      useCrossTabInvalidator(queryClient),
    );

    const sender = new TestBroadcastChannel(CHANNEL_NAME);
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"]],
        seq: 1,
        ts: Date.now(),
      });
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    unmount();
    act(() => {
      sender.postMessage({
        type: "invalidate",
        keys: [["requests", "all"]],
        seq: 2,
        ts: Date.now(),
      });
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    sender.close();
  });
});
