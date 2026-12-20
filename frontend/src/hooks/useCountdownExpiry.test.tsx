import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";

import { useCountdownExpiry } from "@/hooks/useCountdownExpiry";

/**
 * useCountdownExpiry tests (F3.7 — countdown expiration behaviour).
 *
 * One hook root per test file on this environment (see useFilePreview.test.tsx
 * note). We drive state transitions through `rerender` on a single root.
 */
describe("useCountdownExpiry", () => {
  it("reads expired/under24h from the deadline, fires onExpire once, and treats null as expired", () => {
    vi.useFakeTimers();
    const now = Date.now();
    const onExpire = vi.fn();

    // Start with a null deadline: treated as already expired (never throws).
    const { result, rerender, unmount } = renderHook(
      ({ expiresAt }) => useCountdownExpiry(expiresAt, { onExpire, intervalMs: 10 }),
      { initialProps: { expiresAt: null as string | null } },
    );
    expect(result.current.expired).toBe(true);

    // 48h out: not expired, not under 24h.
    rerender({ expiresAt: new Date(now + 48 * 60 * 60 * 1000).toISOString() });
    expect(result.current.expired).toBe(false);
    expect(result.current.under24h).toBe(false);

    // <24h remaining (2h): under24h flips true, still not expired.
    rerender({ expiresAt: new Date(now + 2 * 60 * 60 * 1000).toISOString() });
    expect(result.current.under24h).toBe(true);
    expect(result.current.expired).toBe(false);

    // Deadline 50ms out, then advance past it: onExpire fires once.
    rerender({ expiresAt: new Date(Date.now() + 50).toISOString() });
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(result.current.expired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Advancing further must NOT fire again (exactly-once semantics).
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onExpire).toHaveBeenCalledTimes(1);

    unmount();
    vi.useRealTimers();
  });

  it("fires onExpire again for a NEW deadline after the previous one expired", () => {
    // Regression: firedRef was never reset when expiresAt changed, so after a
    // request was extended (new deadline), onExpire would NOT fire again when
    // the new deadline crossed — the auto-refresh-on-expiry silently died for
    // that request until remount.
    vi.useFakeTimers();
    const onExpire = vi.fn();

    const { result, rerender, unmount } = renderHook(
      ({ expiresAt }) => useCountdownExpiry(expiresAt, { onExpire, intervalMs: 10 }),
      { initialProps: { expiresAt: new Date(Date.now() + 30).toISOString() } },
    );

    // Cross the first deadline → onExpire fires (count = 1).
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.expired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Extend: a fresh deadline 30ms in the future.
    rerender({ expiresAt: new Date(Date.now() + 30).toISOString() });
    expect(result.current.expired).toBe(false);

    // Cross the NEW deadline → onExpire must fire a SECOND time.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.expired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(2);

    unmount();
    vi.useRealTimers();
  });
});
