import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import {
  STORAGE_KEY,
  TERMS_VERSION,
  useTermsAcceptance,
} from "@/hooks/useTermsAcceptance";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("useTermsAcceptance", () => {
  it("empty storage → not accepted", () => {
    const { result } = renderHook(() => useTermsAcceptance());
    expect(result.current.accepted).toBe(false);
  });

  it("accept() writes the current Terms version", () => {
    const { result } = renderHook(() => useTermsAcceptance());
    expect(result.current.accepted).toBe(false);

    act(() => {
      result.current.accept();
    });

    expect(localStorage.getItem(STORAGE_KEY)).toBe(TERMS_VERSION);
    expect(result.current.accepted).toBe(true);
  });

  it("old version → not accepted", () => {
    localStorage.setItem(STORAGE_KEY, "2026-01-01");
    const { result } = renderHook(() => useTermsAcceptance());
    expect(result.current.accepted).toBe(false);
  });

  it("storage event updates state (cross-tab)", () => {
    const { result } = renderHook(() => useTermsAcceptance());
    expect(result.current.accepted).toBe(false);

    act(() => {
      localStorage.setItem(STORAGE_KEY, TERMS_VERSION);
      window.dispatchEvent(
        new StorageEvent("storage", { key: STORAGE_KEY, newValue: TERMS_VERSION }),
      );
    });

    expect(result.current.accepted).toBe(true);

    act(() => {
      localStorage.removeItem(STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: null }));
    });

    expect(result.current.accepted).toBe(false);
  });

  it("localStorage unavailable → graceful fallback, no crash", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { result } = renderHook(() => useTermsAcceptance());
    // Fallback treats as accepted so user is NOT permanently locked out
    expect(result.current.accepted).toBe(true);

    // accept() should also not throw when setItem fails
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => {
      act(() => {
        result.current.accept();
      });
    }).not.toThrow();
  });
});
