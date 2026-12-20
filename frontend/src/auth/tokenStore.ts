/**
 * Token storage adapter.
 *
 * Per FRONTEND_BLUEPRINT.md §6.3, the access token must NEVER live in
 * localStorage (XSS-exposed, health-data sensitive). We persist in
 * `sessionStorage` so a refresh within the same tab keeps the session, while a
 * new tab/window requires re-authentication. The token also lives in memory
 * (AuthContext) for the common path.
 *
 * A single instance is exported for the whole app. The axios client reads from
 * it (sync), and AuthContext writes to it.
 */

const STORAGE_KEY = "pharmy.token";

/**
 * Remember-me choice hint (NOT a secret — just "1"/"0"). Tells the boot
 * sequence whether attempting a silent refresh is worthwhile. The actual
 * session lives in the HttpOnly refresh cookie; this flag merely avoids a
 * doomed refresh POST for users who chose session-only login (or never
 * logged in). Cleared on logout and whenever the session proves dead.
 */
const REMEMBER_KEY = "pharmy.remember";

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.sessionStorage !== "undefined";
}

function isLocalStorageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
  } catch {
    return false;
  }
}

/** Subscribe to cross-tab token changes (storage events are per-window/tab
 * for sessionStorage, so this mainly handles same-tab external mutations). */
type Listener = (token: string | null) => void;
const listeners = new Set<Listener>();

function emit(token: string | null): void {
  for (const l of listeners) l(token);
}

export const tokenStore = {
  get(): string | null {
    if (!isBrowser()) return null;
    return window.sessionStorage.getItem(STORAGE_KEY);
  },

  set(token: string): void {
    if (!isBrowser()) return;
    window.sessionStorage.setItem(STORAGE_KEY, token);
    emit(token);
  },

  clear(): void {
    if (!isBrowser()) return;
    window.sessionStorage.removeItem(STORAGE_KEY);
    emit(null);
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Last Remember-me choice ("1"/"0"), or null if never chosen. */
  getRememberChoice(): boolean | null {
    if (!isLocalStorageAvailable()) return null;
    try {
      const raw = window.localStorage.getItem(REMEMBER_KEY);
      if (raw === "1") return true;
      if (raw === "0") return false;
      return null;
    } catch {
      return null;
    }
  },

  setRememberChoice(remember: boolean): void {
    if (!isLocalStorageAvailable()) return;
    try {
      window.localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
    } catch {
      /* best-effort: choice hint must never break auth */
    }
  },

  clearRememberChoice(): void {
    if (!isLocalStorageAvailable()) return;
    try {
      window.localStorage.removeItem(REMEMBER_KEY);
    } catch {
      /* best-effort */
    }
  },
} as const;
