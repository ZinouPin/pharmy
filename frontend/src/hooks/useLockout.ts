import { useCallback, useEffect, useRef, useState } from "react";

/**
 * useLockout (F2.7) — a live mm:ss countdown that survives re-renders and
 * pauses when the tab is hidden (re-syncing from the absolute deadline on
 * focus). Used by the login form to disable submit and show "Try again in
 * 04:37" while the backend's brute-force limiter holds the account.
 *
 * The deadline is also persisted to sessionStorage so a refresh mid-lockout
 * keeps the countdown accurate.
 */
const LOCKOUT_KEY = "pharmy.lockoutUntil";

function readStoredDeadline(): number | null {
  if (typeof sessionStorage === "undefined") return null;
  const raw = sessionStorage.getItem(LOCKOUT_KEY);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function writeStoredDeadline(ms: number | null): void {
  if (typeof sessionStorage === "undefined") return;
  if (ms === null) sessionStorage.removeItem(LOCKOUT_KEY);
  else sessionStorage.setItem(LOCKOUT_KEY, String(ms));
}

export interface LockoutState {
  /** True while the lockout deadline is in the future. */
  locked: boolean;
  /** Whole seconds remaining (0 when unlocked). */
  secondsLeft: number;
  /** "mm:ss" for display. */
  label: string;
  /** Start a lockout for N seconds from now. */
  start: (seconds: number) => void;
  /** Clear any active lockout. */
  clear: () => void;
}

export function useLockout(): LockoutState {
  const [deadline, setDeadline] = useState<number | null>(() => readStoredDeadline());
  const [now, setNow] = useState(() => Date.now());
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const tick = useCallback(() => setNow(Date.now()), []);

  useEffect(() => {
    const startTicking = () => {
      if (intervalRef.current) return;
      intervalRef.current = setInterval(tick, 1000);
    };
    const stopTicking = () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
        startTicking();
      } else {
        stopTicking();
      }
    };

    if (deadline !== null && document.visibilityState === "visible") startTicking();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stopTicking();
    };
  }, [deadline, tick]);

  const secondsLeft = deadline !== null ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
  const locked = secondsLeft > 0;

  // Auto-clear once expired so the form re-enables.
  useEffect(() => {
    if (deadline !== null && now >= deadline) {
      setDeadline(null);
      writeStoredDeadline(null);
    }
  }, [deadline, now]);

  const start = useCallback((seconds: number) => {
    const ms = Date.now() + Math.max(1, seconds) * 1000;
    setDeadline(ms);
    writeStoredDeadline(ms);
    setNow(Date.now());
  }, []);

  const clear = useCallback(() => {
    setDeadline(null);
    writeStoredDeadline(null);
  }, []);

  const mm = Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, "0");
  const ss = (secondsLeft % 60).toString().padStart(2, "0");

  return { locked, secondsLeft, label: `${mm}:${ss}`, start, clear };
}
