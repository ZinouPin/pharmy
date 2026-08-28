import { useCallback, useSyncExternalStore } from "react";

export const TERMS_VERSION = "2026-08-28";
export const STORAGE_KEY = "pharmy.terms.accepted.v1";

function readAccepted(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === TERMS_VERSION;
  } catch {
    // localStorage unavailable (private mode) — graceful fallback: treat as accepted
    // so the user is NOT permanently locked out. This is intentional for v1.
    return true;
  }
}

function writeAccepted(): void {
  try {
    localStorage.setItem(STORAGE_KEY, TERMS_VERSION);
  } catch {
    /* ignore — storage full / unavailable */
  }
}

function subscribe(callback: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) {
      callback();
    }
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

/**
 * Versioned Terms acceptance hook.
 * - accepted === true only when localStorage[STORAGE_KEY] === TERMS_VERSION
 * - Cross-tab sync via storage event
 * - Graceful fallback when localStorage is unavailable
 */
export function useTermsAcceptance(): {
  accepted: boolean;
  accept: () => void;
} {
  const accepted = useSyncExternalStore(subscribe, readAccepted, () => true);

  const accept = useCallback(() => {
    writeAccepted();
    // Dispatch storage event manually for same-tab listeners (storage event
    // only fires in OTHER tabs). Trigger a synthetic event so the current
    // tab's useSyncExternalStore re-reads immediately even before React
    // re-renders from other state.
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: STORAGE_KEY,
        newValue: TERMS_VERSION,
      }),
    );
  }, []);

  return { accepted, accept };
}

/** Test seam — clear or set the key and dispatch a storage event. */
export function __resetTermsForTest__(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function __setTermsForTest__(value: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* ignore */
  }
}
