/**
 * AuthContext (F1.5 / F2.5 / F2.6) — single source of truth for identity.
 *
 * Responsibilities:
 *  - Hold the authenticated user (id, role, status) + access token.
 *  - Persist the token to sessionStorage (never localStorage) via tokenStore.
 *  - Expose login() / logout() / logoutAll() / isAuthenticated().
 *  - Bootstrap the session on mount and after login by resolving the user via
 *    resolveCurrentUser() — a single isolated abstraction. When the backend
 *    ships GET /auth/me, only resolveCurrentUser.ts changes.
 *
 * The role hint is stored alongside the token so a refresh can boot straight
 * into the right dashboard. The hint is NOT trusted for access — every
 * protected route re-validates via the live dashboard response.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { authApi } from "@/api";
import { toHttpError, trySilentRefresh, type HttpError } from "@/api/client";
import { tokenStore } from "@/auth/tokenStore";
import { resolveCurrentUser } from "@/auth/resolveCurrentUser";
import type { AuthUser, UserRole, UserStatus } from "@/types/domain";

/* ------------------------------------------------------- session hint */

const ROLE_HINT_KEY = "pharmy.role";

function writeRoleHint(role: UserRole): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(ROLE_HINT_KEY, role);
}

function clearRoleHint(): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(ROLE_HINT_KEY);
}

/* --------------------------------------------------------- context type */

export type AuthPhase = "loading" | "anonymous" | "authed";

export interface AuthState {
  phase: AuthPhase;
  user: AuthUser | null;
}

/** Reason login() rejects — lets callers map to precise UX. */
export type LoginRejection =
  | "invalid-credentials"
  | "locked"
  | "suspended"
  | "not-approved"
  | "maintenance"
  | "unknown";

export class LoginError extends Error {
  readonly reason: LoginRejection;
  readonly lockoutSeconds?: number;
  constructor(reason: LoginRejection, message: string, lockoutSeconds?: number) {
    super(message);
    this.name = "LoginError";
    this.reason = reason;
    this.lockoutSeconds = lockoutSeconds;
  }
}

export interface AuthContextValue extends AuthState {
  /** Convenience flag — true only when phase === "authed". */
  isAuthenticated: boolean;
  /** Current user's role, or null when anonymous/loading. */
  role: UserRole | null;
  /** Current user's status, or null when anonymous/loading. */
  status: UserStatus | null;
  /** Authenticate with phone/password; returns the user on success.
   *  `remember=false` issues a session-only refresh cookie (dies with the
   *  browser); `true` (default) persists it per server policy. Throws
   *  LoginError on any rejection (401/423/403/503/etc). */
  login: (phone: string, password: string, remember?: boolean) => Promise<AuthUser>;
  /** Clear the local session and revoke the current refresh session on the server. */
  logout: () => Promise<void>;
  /** Server-side logout-all: bumps token_version, then clears locally. */
  logoutAll: () => Promise<void>;
  /** Patch the in-memory user (e.g. after a status change notification). */
  updateUser: (patch: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/* --------------------------------------------------------- provider */

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    // Boot through "loading" whenever a session might exist: a cached
    // access token (same-tab reload) OR a remembered choice (the HttpOnly
    // refresh cookie may survive a restart). Otherwise anonymous, no flash.
    return tokenStore.get() || tokenStore.getRememberChoice()
      ? { phase: "loading", user: null }
      : { phase: "anonymous", user: null };
  });

  // Guards against race conditions (concurrent logouts) + double bootstrap.
  const bootstrapping = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const applySession = useCallback((user: AuthUser) => {
    tokenStore.set(user.token);
    writeRoleHint(user.role);
    if (mounted.current) setState({ phase: "authed", user });
  }, []);

  const clearSession = useCallback(() => {
    tokenStore.clear();
    tokenStore.clearRememberChoice();
    clearRoleHint();
    if (mounted.current) setState({ phase: "anonymous", user: null });
  }, []);

  /** Validate a stored token by resolving the current user. */
  const bootstrap = useCallback(async () => {
    if (bootstrapping.current) return;
    bootstrapping.current = true;
    try {
      let token = tokenStore.get();
      if (!token) {
        // No cached access token (fresh tab / restarted browser). If the
        // user chose Remember-me, the HttpOnly refresh cookie may still be
        // alive — try a single silent refresh before giving up.
        if (!tokenStore.getRememberChoice()) {
          if (mounted.current) setState({ phase: "anonymous", user: null });
          return;
        }
        token = await trySilentRefresh();
        if (!token) {
          // No usable cookie (expired/revoked/cleared) — stay logged out
          // and drop the stale hint so we don't retry every boot.
          clearSession();
          return;
        }
      }
      const result = await resolveCurrentUser(token);
      if (mounted.current && result.ok) {
        setState({ phase: "authed", user: result.user });
      } else if (mounted.current) {
        // Expired / suspended / unknown — drop the local session.
        clearSession();
      }
    } catch {
      if (mounted.current) clearSession();
    } finally {
      bootstrapping.current = false;
    }
  }, [clearSession]);

  // Boot once on mount (and when the token appears/clears externally).
  useEffect(() => {
    if (tokenStore.get() || tokenStore.getRememberChoice()) void bootstrap();
    const unsubscribe = tokenStore.subscribe((token) => {
      if (!token && state.phase === "authed") clearSession();
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------------------------------- public actions */

  const login = useCallback(
    async (phone: string, password: string, remember = true): Promise<AuthUser> => {
      // 1) Obtain a token. Map auth-specific failures precisely.
      let access_token: string;
      try {
        const tokenRes = await authApi.login(phone, password, remember);
        access_token = tokenRes.access_token;
      } catch (err) {
        throw mapLoginError(err);
      }
      // Record the persistence choice (non-sensitive hint only) so boot
      // knows whether a silent refresh is worthwhile.
      tokenStore.setRememberChoice(remember);
      // 2) Resolve role/status from the token.
      const result = await resolveCurrentUser(access_token, phone);
      if (!result.ok) {
        // Resolution failed (e.g. suspended, expired right away).
        throw mapResolveRejection(result.reason);
      }
      applySession(result.user);
      return result.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Best-effort; clear locally regardless.
    }
    clearSession();
  }, [clearSession]);

  const logoutAll = useCallback(async () => {
    try {
      await authApi.logoutAll();
    } catch {
      // Best-effort; clear locally regardless.
    }
    clearSession();
  }, [clearSession]);

  const updateUser = useCallback((patch: Partial<AuthUser>) => {
    setState((prev) => {
      if (prev.phase !== "authed" || !prev.user) return prev;
      const nextUser = { ...prev.user, ...patch };
      if (patch.token) {
        tokenStore.set(patch.token);
        if (patch.role) writeRoleHint(patch.role);
      }
      return { phase: "authed", user: nextUser };
    });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      phase: state.phase,
      user: state.user,
      isAuthenticated: state.phase === "authed",
      role: state.phase === "authed" ? (state.user?.role ?? null) : null,
      status: state.phase === "authed" ? (state.user?.status ?? null) : null,
      login,
      logout,
      logoutAll,
      updateUser,
    }),
    [state, login, logout, logoutAll, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/* --------------------------------------------------------- error mapping */

/** Parse the backend lockout hint from an error's detail text, if present.
 *  Backend writes "...Try again in N seconds." on brute-force lockout. */
function extractLockoutSeconds(error: HttpError): number | undefined {
  const detail = error.message;
  const match = /(\d+)\s*(seconds|sec|s)\b/i.exec(detail);
  if (match && match[1]) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

function mapLoginError(err: unknown): LoginError {
  const httpError = toHttpError(err);
  // 423 Locked → account throttled by brute-force limiter.
  if (httpError.status === 423) {
    return new LoginError(
      "locked",
      "Too many failed attempts.",
      extractLockoutSeconds(httpError),
    );
  }
  // 503 → maintenance mode (the platform isn't taking logins).
  if (httpError.status === 503) {
    return new LoginError("maintenance", "Platform is in maintenance mode.");
  }
  if (httpError.status === 403) {
    if (/suspended/i.test(httpError.message)) {
      return new LoginError("suspended", "Your account has been suspended.");
    }
    if (/approved/i.test(httpError.message)) {
      return new LoginError("not-approved", "Your pharmacist account hasn’t been approved.");
    }
  }
  // 401 (or network) → invalid credentials is the safe default.
   return new LoginError("invalid-credentials", "Phone or password is incorrect.");
}

function mapResolveRejection(
  reason: "expired" | "suspended" | "not-approved" | "unknown",
): LoginError {
  switch (reason) {
    case "suspended":
      return new LoginError("suspended", "Your account has been suspended.");
    case "not-approved":
      return new LoginError("not-approved", "Your pharmacist account hasn’t been approved.");
    default:
      return new LoginError("unknown", "Unable to sign in. Please try again.");
  }
}

/* --------------------------------------------------------- consumer */

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an <AuthProvider>.");
  }
  return ctx;
}
