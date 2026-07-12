import { Navigate, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "@/auth";
import { statusRedirectFor } from "@/routes/guards";

/**
 * Pharmacist status gate. Used as a pathless route `element`: it renders an
 * <Outlet/> so child routes appear only when the pharmacist may reach the
 * current path (approved, or on a "safe" page like /pending or /profile).
 * Otherwise it redirects to the gate screen.
 *
 * Layout in the router:
 *   {
 *     element: <PharmacistStatusGate />,
 *     children: [{ path: "feed", ... }, { path: "responses", ... }],
 *   }
 */
export function PharmacistStatusGate() {
  const { role, status } = useAuth();
  const location = useLocation();

  const redirect = statusRedirectFor(role, status, location.pathname);
  if (redirect) {
    return <Navigate to={redirect} replace />;
  }
  return <Outlet />;
}
