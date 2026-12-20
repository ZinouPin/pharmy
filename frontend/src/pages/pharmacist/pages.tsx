import { AccountSettings } from "@/features/settings/AccountSettings";
import { OpenStatusCard } from "@/features/pharmacist/OpenStatusCard";
import { useAuth } from "@/auth";

export function PharmacistProfilePage() {
  // F2.9 — real account/security settings.
  const { role, status } = useAuth();
  const canToggle = role === "pharmacist" && status === "approved";
  return (
    <div className="flex flex-col gap-6">
      {canToggle ? <OpenStatusCard /> : null}
      <AccountSettings />
    </div>
  );
}
