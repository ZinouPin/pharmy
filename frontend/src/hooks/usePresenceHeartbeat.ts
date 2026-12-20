import { useEffect, useRef } from "react";

import { useAuth } from "@/auth";
import { presenceApi } from "@/api/openServices";

/**
 * Pharmacist presence heartbeat for Open Services (pharmacy OPEN =
 * app connected AND manual OPEN flag).
 *
 * Runs ONLY for approved pharmacists. Beats every 30s, immediately on
 * mount, and whenever the tab becomes visible again. A throttled
 * background tab still fires ~1/min — inside the server's 180s
 * freshness threshold, so a backgrounded-but-alive app keeps its
 * pharmacy OPEN. A `pagehide` keepalive beacon marks the app CLOSED
 * within seconds of a real close instead of at threshold expiry.
 *
 * Best-effort by contract: every failure is swallowed (a presence
 * failure must never toast, log out, or break the session — the next
 * beat retries). Requests use `_silent` so a dead session rejects
 * quietly instead of opening the session-expired dialog.
 */
const HEARTBEAT_INTERVAL_MS = 30_000;

async function beat(): Promise<void> {
  try {
    await presenceApi.heartbeat();
  } catch {
    /* best-effort — the next beat retries */
  }
}

export function usePresenceHeartbeat(): void {
  const { role, status } = useAuth();
  const enabled = role === "pharmacist" && status === "approved";
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!enabled) return;

    void beat();
    const timer = setInterval(() => {
      if (enabledRef.current) void beat();
    }, HEARTBEAT_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible" && enabledRef.current) void beat();
    };
    const onPageHide = () => {
      if (!enabledRef.current) return;
      // keepalive fetch (not sendBeacon — beacons can't carry the
      // Bearer header). Best-effort: never awaited, never throws.
      try {
        const token = window.sessionStorage.getItem("pharmy.token");
        const base = import.meta.env.VITE_API_URL ?? "/api";
        void fetch(`${base}/me/presence/offline`, {
          method: "POST",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            "Content-Type": "application/json",
          },
          keepalive: true,
        }).catch(() => undefined);
      } catch {
        /* unload path — nothing to do */
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [enabled]);
}
