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

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.sessionStorage !== "undefined";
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
} as const;
