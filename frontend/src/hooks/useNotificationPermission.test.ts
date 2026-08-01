import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useNotificationPermission } from "@/hooks/useNotificationPermission";

const fakeState = vi.hoisted(() => ({
  permission: "default",
  focusListeners: [] as Array<() => void>,
}));

class FakePermissionStatus extends EventTarget {
  state: string = "prompt";
}

const fakeStatus = new FakePermissionStatus();

beforeEach(() => {
  fakeState.permission = "default";
  fakeState.focusListeners.length = 0;
  fakeStatus.state = "prompt";

  class FakeNotification {
    static get permission(): NotificationPermission {
      return fakeState.permission;
    }
    static requestPermission = vi.fn(
      (): Promise<NotificationPermission> => Promise.resolve(fakeState.permission),
    );
  }
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal(
    "navigator",
    Object.defineProperties(
      {},
      {
        permissions: {
          value: { query: vi.fn((): Promise<FakePermissionStatus> => Promise.resolve(fakeStatus)) },
          configurable: true,
        },
        serviceWorker: { value: {}, configurable: true },
      },
    ),
  );

  vi.spyOn(window, "addEventListener").mockImplementation(((type: string, cb: EventListener) => {
    if (type === "focus") fakeState.focusListeners.push(cb as () => void);
    return window;
  }) as typeof window.addEventListener);
  vi.spyOn(window, "removeEventListener").mockImplementation((() => {}) as typeof window.removeEventListener);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useNotificationPermission", () => {
  it("mirrors Notification.permission on mount", () => {
    fakeState.permission = "granted";
    const { result } = renderHook(() => useNotificationPermission());
    expect(result.current.permission).toBe("granted");
    expect(result.current.supported).toBe(true);
  });

  it("reports unsupported when the Notification API is missing", () => {
    vi.stubGlobal("Notification", undefined);
    const { result } = renderHook(() => useNotificationPermission());
    expect(result.current.permission).toBe("unsupported");
    expect(result.current.supported).toBe(false);
  });

  it("updates when the PermissionStatus change event fires", async () => {
    const { result } = renderHook(() => useNotificationPermission());
    // Let the async permissions.query resolve so the change listener is attached.
    await act(async () => {});
    expect(result.current.permission).toBe("default");

    fakeState.permission = "granted";
    act(() => {
      fakeStatus.dispatchEvent(new Event("change"));
    });

    expect(result.current.permission).toBe("granted");
  });

  it("updates when the window regains focus (fallback for engines without change)", () => {
    const { result } = renderHook(() => useNotificationPermission());
    expect(result.current.permission).toBe("default");

    fakeState.permission = "denied";
    act(() => {
      for (const cb of fakeState.focusListeners) cb();
    });

    expect(result.current.permission).toBe("denied");
  });

  it("requestPermission resolves with the browser's answer", async () => {
    const { result } = renderHook(() => useNotificationPermission());

    let outcome: NotificationPermission | undefined;
    await act(async () => {
      outcome = await result.current.requestPermission();
    });

    expect(outcome).toBe("default");
  });
});
