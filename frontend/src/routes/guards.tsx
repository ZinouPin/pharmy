/**
 * Route guards (F1.6).
 *
 * Three composeable guards:
 *  - <PublicRoute>        only anonymous users (login/register/landing).
 *  - <ProtectedRoute>     any authenticated user; redirects to /login otherwise.
 *  - <RoleRoute role=...> restricts to one or more roles; redirects to the
 *                         user's own home if the role doesn't match.
 *
 * Status gating (pending/rejected/suspended pharmacists) is enforced at the
 * page level via useStatusGate(), because the allowed set of pages depends on
 * status (e.g. a pending pharmacist can still reach /settings + /pending).
 *
 * All redirects preserve the originally requested path in `state.from` so the
 * login flow can return the user where they meant to go.
 */
import { type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "@/auth";
import { ROLE_HOME } from "@/lib/domain";
import type { UserRole, UserStatus } from "@/types/domain";

interface LocationState {
  from?: { pathname: string };
}

function useReturnTo(): LocationState {
  const location = useLocation();
  return { from: { pathname: location.pathname + location.search } };
}

/* ----------------------------------------------------- PublicRoute */

/** Accessible only when NOT authenticated. Authenticated users are bounced to
 *  their role home (so visiting /login while signed in doesn't show the form). */
export function PublicRoute({ children }: { children: ReactNode }) {
  const { phase, isAuthenticated, role } = useAuth();

  if (phase === "loading") {
    return <RouteSplash />;
  }
  if (isAuthenticated && role) {
    return <Navigate to={ROLE_HOME[role]} replace />;
  }
  return <>{children}</>;
}

/* -------------------------------------------------- ProtectedRoute */

// CANDIDATE FOR REMOVAL (Phase 9.5 safe-deletion audit): ProtectedRoute has no
// runtime usage — routes/index.tsx uses RoleRoute for all authenticated areas
// and PublicRoute for anonymous ones. It is preserved here because it is a
// public export of the guards module and could be referenced dynamically or by
// future routes; deleting a guard export carries nonzero risk. Not deleted
// pending confirmation of zero dynamic references.

/** Accessible only when authenticated. Otherwise redirect to /login. */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { phase, isAuthenticated } = useAuth();
  const state = useReturnTo();

  if (phase === "loading") {
    return <RouteSplash />;
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" state={state} replace />;
  }
  return <>{children}</>;
}

/* ------------------------------------------------------- RoleRoute */

interface RoleRouteProps {
  /** One or more allowed roles. Named `allow` to avoid clashing with the ARIA
   *  `role` attribute (which jsx-a11y/aria-role would flag). */
  allow: UserRole | UserRole[];
  children: ReactNode;
}

/** Restrict access to the given role(s). Other authenticated users are
 *  redirected to their own role home. Requires ProtectedRoute semantics. */
export function RoleRoute({ allow, children }: RoleRouteProps) {
  const { phase, isAuthenticated, role: currentRole } = useAuth();
  // Hooks must be called unconditionally — compute the return-to once.
  const returnTo = useReturnTo();

  if (phase === "loading") {
    return <RouteSplash />;
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" state={returnTo} replace />;
  }
  const allowed = Array.isArray(allow) ? allow : [allow];
  if (!currentRole || !allowed.includes(currentRole)) {
    // Signed in but wrong role — send them home.
    return <Navigate to={currentRole ? ROLE_HOME[currentRole] : "/login"} replace />;
  }
  return <>{children}</>;
}

/* --------------------------------------------------- status gating */

/**
 * Decide where a user of a given (role,status) should be, given the page they
 * are trying to reach. Returns a redirect target or null (allowed).
 *
 * Pharmacists are the main gated population:
 *  - pending:  only feed-blocked areas; everything else -> /pharmacist/pending
 *  - rejected: -> /pharmacist/pending (which renders a rejected variant)
 *  - suspended: handled globally (axios 403), but we also redirect here.
 */
export function statusRedirectFor(
  role: UserRole | null,
  status: UserStatus | null,
  pathname: string,
): string | null {
  if (role !== "pharmacist") return null;

  // Pages a gated pharmacist may always reach.
  const safePages = ["/pharmacist/pending", "/pharmacist/profile"];
  if (safePages.some((p) => pathname.startsWith(p))) return null;

  if (status === "pending" || status === "rejected" || status === "suspended") {
    return "/pharmacist/pending";
  }
  return null;
}

/* ------------------------------------------------------- splash */

function RouteSplash() {
  // Tiny inline spinner shown during the session bootstrap; avoids importing
  // the full component system into the guard hot path.
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading"
      className="flex min-h-screen items-center justify-center bg-background"
    >
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
