import { useEffect, useRef, useState } from "react";

import { msUntil } from "@/lib/time";

/**
 * Countdown-to-expiry hook (F3.7).
 *
 * Reports two things a detail screen needs:
 *   1. `expired` — whether the deadline has passed (re-evaluated each tick).
 *   2. `under24h` — whether <24h remain, for visual escalation.
 *
 * `onExpire` fires EXACTLY once, the first tick the deadline crosses into the
 * past. Request-detail pages use it to invalidate the query so the backend's
 * status (flipped to "expired" by the scheduler) shows without a manual refresh.
 *
 * Ticks every `intervalMs` (default 1s) only while the tab is visible, matching
 * the <Countdown> component's behaviour.
 */
export function useCountdownExpiry(
  expiresAt: string | null,
  options?: {
    onExpire?: () => void;
    intervalMs?: number;
  },
): { expired: boolean; under24h: boolean } {
  const intervalMs = options?.intervalMs ?? 1000;
  const [expired, setExpired] = useState<boolean>(() =>
    expiresAt ? msUntil(expiresAt) <= 0 : true,
  );
  const [under24h, setUnder24h] = useState<boolean>(() => {
    if (!expiresAt) return false;
    const ms = msUntil(expiresAt);
    return ms > 0 && ms < 24 * 60 * 60 * 1000;
  });
  const firedRef = useRef(false);
  const onExpireRef = useRef(options?.onExpire);
  onExpireRef.current = options?.onExpire;

  useEffect(() => {
    if (!expiresAt) return;

    // Reset the "already fired" guard for THIS deadline. Without this, after a
    // request is extended (new `expiresAt`), firedRef stays true from the old
    // deadline and the onExpire callback never fires when the new deadline
    // passes — the auto-refresh-on-expiry would silently die for that request.
    firedRef.current = false;

    const tick = () => {
      const ms = msUntil(expiresAt);
      const nowExpired = ms <= 0;
      setUnder24h(ms > 0 && ms < 24 * 60 * 60 * 1000);
      if (nowExpired && !firedRef.current) {
        firedRef.current = true;
        setExpired(true);
        onExpireRef.current?.();
      } else {
        setExpired(nowExpired);
      }
    };

    const start = () => {
      tick();
      return window.setInterval(tick, intervalMs);
    };
    const onVisibility = () => {
      // Resync immediately when returning to the tab.
      if (document.visibilityState === "visible") {
        tick();
      }
    };

    let handle: number | null = null;
    if (document.visibilityState === "visible") handle = start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (handle !== null) window.clearInterval(handle);
    };
  }, [expiresAt, intervalMs]);

  return { expired, under24h };
}
