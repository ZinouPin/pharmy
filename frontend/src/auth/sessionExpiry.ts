/**
 * Session-expiry channel (F2.4).
 *
 * The axios 401 interceptor runs outside React; it signals "token expired" via
 * this store. A <SessionExpiredDialog> subscribes and opens. After a successful
 * re-login, the caller calls resolve() so the dialog can route the user back to
 * the route they were on — no full-page redirect, no lost state.
 *
 * Keep this minimal and side-effect free so the interceptor stays testable.
 */

export interface SessionExpiryState {
  open: boolean;
  /** Pathname+search the user was on when expiry hit, so we can return there. */
  returnTo: string | null;
}

type Listener = (state: SessionExpiryState) => void;

const listeners = new Set<Listener>();
let current: SessionExpiryState = { open: false, returnTo: null };

function emit(): void {
  for (const l of listeners) l(current);
}

export const sessionExpiry = {
  get(): SessionExpiryState {
    return current;
  },
  /** Fire expiry from the interceptor; preserves the intended destination. */
  trigger(returnTo: string): void {
    current = { open: true, returnTo };
    emit();
  },
  /** Close without resolving (e.g. user dismissed). */
  close(): void {
    current = { open: false, returnTo: null };
    emit();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Test seam: clear state and drop listeners between test cases. */
  _resetForTests(): void {
    current = { open: false, returnTo: null };
    listeners.clear();
  },
} as const;
