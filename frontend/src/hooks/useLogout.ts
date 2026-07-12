import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useNavigate } from "react-router-dom";

import { useAuth } from "@/auth";
import { toast } from "sonner";

/**
 * Logout flow: clear the session + the query cache (so no stale patient data
 * lingers) + redirect to /login. Optionally invalidates all server-side
 * tokens via logout-all.
 */
export function useLogout() {
  const { logout, logoutAll } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const signOut = useCallback(
    async (opts?: { everywhere?: boolean }) => {
      try {
        if (opts?.everywhere) {
          await logoutAll();
        }
      } finally {
        // Always clear locally, even if logoutAll failed.
        logout();
        queryClient.clear();
        toast.success("Signed out");
        navigate("/login", { replace: true });
      }
    },
    [logout, logoutAll, queryClient, navigate],
  );

  return signOut;
}
