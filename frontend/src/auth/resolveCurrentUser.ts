/**
 * resolveCurrentUser (F2.5/F2.6).
 *
 * Turn an access token into a fully hydrated AuthUser (role + status + real
 * created_at). Calls GET /auth/me instead of probing dashboard endpoints.
 */
import { authApi } from "@/api";
import { toHttpError, type HttpError } from "@/api/client";
import type { AuthUser } from "@/types/domain";

export type ResolveResult =
  | { ok: true; user: AuthUser }
  | { ok: false; reason: "expired" | "suspended" | "not-approved" | "unknown"; error?: HttpError };

/** Resolve the current user from a freshly-obtained token. */
export async function resolveCurrentUser(
  token: string,
  _knownPhone?: string,
): Promise<ResolveResult> {
  // The token isn't in tokenStore yet (the caller stores it only AFTER this
  // resolves), so we attach it explicitly. The request interceptor respects a
  // caller-set header and won't overwrite it.
  const probeConfig = {
    headers: { Authorization: `Bearer ${token}` },
    // Silent: errors are mapped to ResolveResult, not toasts.
    _silent: true as const,
  };

  try {
    const user = await authApi.me(probeConfig);
    return {
      ok: true,
      user: { ...user, token } as AuthUser,
    };
  } catch (err) {
    const httpError = toHttpError(err);
    // 401 → token itself is bad.
    if (httpError.status === 401) {
      return { ok: false, reason: "expired", error: httpError };
    }
    // 403 with a status signal.
    if (httpError.status === 403) {
      if (/suspended/i.test(httpError.message)) {
        return { ok: false, reason: "suspended", error: httpError };
      }
      if (/approved/i.test(httpError.message)) {
        return {
          ok: true,
          user: {
            id: "bootstrap",
            name: "",
            phone: _knownPhone ?? "",
            role: "pharmacist",
            status: "pending",
            created_at: new Date().toISOString(),
            token,
          },
        };
      }
    }
    // 503/5xx/network — surface as unknown.
    return { ok: false, reason: "unknown", error: httpError };
  }
}
