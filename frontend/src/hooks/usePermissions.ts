import { useAuth } from "@/auth";
import type { UserRole, UserStatus } from "@/types/domain";

/**
 * Permissions hook (F1.6/F1.12 helper). Centralises role/status checks so
 * components don't sprinkle string comparisons everywhere.
 */
export function usePermissions() {
  const { role, status, isAuthenticated } = useAuth();

  return {
    isAuthenticated,
    role,
    status,
    hasRole: (r: UserRole | UserRole[]) => {
      if (!role) return false;
      const allowed = Array.isArray(r) ? r : [r];
      return allowed.includes(role);
    },
    hasStatus: (s: UserStatus | UserStatus[]) => {
      if (!status) return false;
      const allowed = Array.isArray(s) ? s : [s];
      return allowed.includes(status);
    },
    /** Approved pharmacist = role pharmacist AND status approved (write access). */
    isApprovedPharmacist: role === "pharmacist" && status === "approved",
    /** Gated pharmacist (cannot use the feed). */
    isGatedPharmacist:
      role === "pharmacist" &&
      (status === "pending" || status === "rejected" || status === "suspended"),
  };
}
