/**
 * resolveCurrentUser (F2.5/F2.6).
 *
 * Single, isolated abstraction for turning an access token into a fully
 * hydrated AuthUser (role + status). Today the backend has no GET /auth/me
 * (see FRONTEND_BLUEPRINT.md §21), so we resolve by probing the role-scoped
 * dashboard endpoints — the first that accepts the token identifies the role,
 * and a 403 with "Pharmacist account not approved" reveals the gated status.
 *
 * >>> When the backend ships GET /auth/me, ONLY THIS FILE CHANGES. <<<
 *
 * It returns a discriminated result so callers (AuthContext) can branch on
 * exactly why resolution failed (expired token, suspended, not-approved, …)
 * without re-parsing HTTP errors.
 */
import { dashboardApi } from "@/api";
import { toHttpError, type HttpError } from "@/api/client";
import type { AuthUser, UserRole, UserStatus } from "@/types/domain";

export type ResolveResult =
  | { ok: true; user: AuthUser }
  | { ok: false; reason: "expired" | "suspended" | "not-approved" | "unknown"; error?: HttpError };

/**
 * Default status per role when the dashboard call succeeds (a successful
 * patient/admin dashboard implies active; a successful pharmacist dashboard
 * implies approved, since non-approved pharmacists are rejected at the dep
 * layer with 403).
 */
const DEFAULT_STATUS_FOR_ROLE: Record<UserRole, UserStatus> = {
  patient: "active",
  pharmacist: "approved",
  admin: "active",
};

/** Resolve the current user from a freshly-obtained token. */
export async function resolveCurrentUser(
  token: string,
  knownPhone?: string,
): Promise<ResolveResult> {
  const base = {
    id: "bootstrap",
    name: "",
    phone: knownPhone ?? "",
    created_at: new Date().toISOString(),
    token,
  };

  // Per-request Authorization header: the token isn't in tokenStore yet (the
  // caller stores it only AFTER this resolves), so we attach it explicitly.
  // The request interceptor respects a caller-set header and won't overwrite it.
  const probeConfig = {
    headers: { Authorization: `Bearer ${token}` },
    // Silent: wrong-role probes legitimately return 403 — that's how we
    // discover the role. It must NOT trigger the global "permission denied"
    // toast, so we tell the response interceptor to skip its side effects.
    _silent: true as const,
  };

  // Order matters only for efficiency; a wrong-role call returns 403 (handled
  // below) rather than mutating anything. We try patient (most common) first.
  const probes: Array<{ role: UserRole; call: () => Promise<unknown> }> = [
    { role: "patient", call: () => dashboardApi.patient(probeConfig) },
    { role: "pharmacist", call: () => dashboardApi.pharmacist(probeConfig) },
    { role: "admin", call: () => dashboardApi.admin(probeConfig) },
  ];

  for (const { role, call } of probes) {
    try {
      await call();
      return {
        ok: true,
        user: { ...base, role, status: DEFAULT_STATUS_FOR_ROLE[role] },
      };
    } catch (err) {
      const httpError = toHttpError(err);
      // 401 → token itself is bad; stop probing, report expired.
      if (httpError.status === 401) {
        return { ok: false, reason: "expired", error: httpError };
      }
      // 403 with a status signal tells us the role AND the gated status.
      if (httpError.status === 403) {
        if (/suspended/i.test(httpError.message)) {
          return { ok: false, reason: "suspended", error: httpError };
        }
        if (/approved/i.test(httpError.message)) {
          // We know it's a pharmacist that isn't approved yet. We can't tell
          // pending vs rejected from the probe alone; default to pending and
          // let the gate screen refine via later data. Still — resolve as a
          // user so AuthContext hydrates with role/status.
          return {
            ok: true,
            user: { ...base, role: "pharmacist", status: "pending" },
          };
        }
        // Generic 403 → wrong role for this probe; try the next one.
      }
      // 503/5xx/network — surface as unknown; the maintenance interceptor
      // handles the 503 case globally.
      if (httpError.status !== 403) {
        return { ok: false, reason: "unknown", error: httpError };
      }
    }
  }

  return { ok: false, reason: "unknown" };
}
