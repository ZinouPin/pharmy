import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useInstallPrompt, __resetDeferredPromptForTest__ } from "@/hooks/useInstallPrompt";

const DISMISSED_KEY = "pharmy.pwa-install.dismissed.v1";

function setupMobileUA(ios = false) {
  vi.stubGlobal(
    "navigator",
    Object.defineProperties(
      {},
      {
        userAgent: {
          get: () =>
            ios
              ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
              : "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
          configurable: true,
        },
        standalone: {
          get: () => undefined,
          configurable: true,
        },
      },
    ),
  );
}

function setupDesktopUA() {
  vi.stubGlobal(
    "navigator",
    Object.defineProperties(
      {},
      {
        userAgent: {
          get: () =>
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          configurable: true,
        },
        standalone: {
          get: () => undefined,
          configurable: true,
        },
      },
    ),
  );
}

function setupStandaloneUA() {
  vi.stubGlobal(
    "navigator",
    Object.defineProperties(
      {},
      {
        userAgent: {
          get: () =>
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
          configurable: true,
        },
        standalone: {
          get: () => undefined,
          configurable: true,
        },
      },
    ),
  );
  // Override matchMedia to report standalone mode
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query === "(display-mode: standalone)",
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function mockBeforeInstallPromptEvent(
  outcome: "accepted" | "dismissed" = "accepted",
) {
  const event = new Event("beforeinstallprompt");
  const preventDefault = vi.fn();
  const prompt = vi.fn();
  const userChoice = Promise.resolve({ outcome });
  Object.defineProperties(event, {
    preventDefault: { value: preventDefault },
    prompt: { value: prompt },
    userChoice: { get: () => userChoice },
  });
  return { event, preventDefault, prompt, userChoice };
}

describe("useInstallPrompt", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    __resetDeferredPromptForTest__();
  });

  it("returns mobile=true for an Android UA", () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.mobile).toBe(true);
    expect(result.current.ios).toBe(false);
  });

  it("returns ios=true for an iPhone UA", () => {
    setupMobileUA(true);
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.mobile).toBe(true);
    expect(result.current.ios).toBe(true);
  });

  it("returns mobile=false for a desktop UA", () => {
    setupDesktopUA();
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.mobile).toBe(false);
    expect(result.current.ios).toBe(false);
  });

  it("captures the deferred beforeinstallprompt event", () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.canInstall).toBe(false);

    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(true);
  });

  it("does not capture the event when already standalone", () => {
    setupStandaloneUA();
    const { result } = renderHook(() => useInstallPrompt());

    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(false);
    expect(result.current.standalone).toBe(true);
  });

  it("does not capture the event when dismissed flag is set", () => {
    setupMobileUA();
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));

    const { result } = renderHook(() => useInstallPrompt());

    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(false);
    expect(result.current.dismissed).toBe(true);
  });

  it("prompt() returns 'accepted' and writes the dismissal flag", async () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());

    const { event } = mockBeforeInstallPromptEvent("accepted");
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(true);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.prompt();
    });

    expect(outcome).toBe("accepted");
    expect(localStorage.getItem(DISMISSED_KEY)).not.toBeNull();
    expect(result.current.dismissed).toBe(true);
  });

  it("prompt() returns 'dismissed' without writing the flag", async () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());

    const { event } = mockBeforeInstallPromptEvent("dismissed");
    act(() => {
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(true);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.prompt();
    });

    expect(outcome).toBe("dismissed");
    expect(localStorage.getItem(DISMISSED_KEY)).toBeNull();
  });

  it("prompt() returns 'unavailable' when no deferred event", async () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.prompt();
    });

    expect(outcome).toBe("unavailable");
  });

  it("dismissForever() persists the flag", () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());

    act(() => {
      result.current.dismissForever();
    });

    expect(localStorage.getItem(DISMISSED_KEY)).not.toBeNull();
    expect(result.current.dismissed).toBe(true);
  });

  it("appinstalled event clears the deferred event", () => {
    setupMobileUA();
    const { result } = renderHook(() => useInstallPrompt());

    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });
    expect(result.current.canInstall).toBe(true);

    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });

    expect(result.current.canInstall).toBe(false);
  });

  it("captures the event even when dispatched BEFORE hook mount", () => {
    setupMobileUA();

    // Simulates the real-world scenario: Chrome fires beforeinstallprompt
    // early, before React mounts. The module-level listener catches it.
    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });

    // Mount the hook AFTER the event fired — useState init must read the
    // module-level capture (pure read, no side effect from prev test).
    const { result } = renderHook(() => useInstallPrompt());
    expect(result.current.canInstall).toBe(true);
  });

  it("consumes the module-level capture only once (idempotent across re-render)", () => {
    setupMobileUA();
    const { result, rerender } = renderHook(() => useInstallPrompt());
    expect(result.current.canInstall).toBe(false);

    const { event } = mockBeforeInstallPromptEvent();
    act(() => {
      window.dispatchEvent(event);
    });
    expect(result.current.canInstall).toBe(true);

    // Re-render simulates StrictMode double-effect or parent update.
    // Should still show canInstall=true, not fall back to null.
    act(() => {
      rerender();
    });
    expect(result.current.canInstall).toBe(true);
  });
});
