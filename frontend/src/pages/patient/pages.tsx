import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AccountSettings } from "@/features/settings/AccountSettings";

/**
 * Patient pages still resolved through the generic `PatientPage` router wrapper
 * (the F1 pattern). The F3 request-loop screens — dashboard, new request, my
 * requests, request detail, notifications — live in their own dedicated files
 * and are lazy-loaded directly by the router. This module keeps the smaller
 * surfaces that don't warrant a dedicated chunk yet.
 */

/** Patient profile/settings (F2.9). */
export function PatientProfilePage() {
  return <AccountSettings />;
}

/** Convenience back-to-dashboard link used by sub-pages. */
export function BackToDashboard() {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link to="/patient/dashboard">
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>
    </Button>
  );
}
