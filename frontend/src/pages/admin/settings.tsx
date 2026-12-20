import { AccountSettings } from "@/features/settings/AccountSettings";
import { MaintenanceCard } from "@/features/settings/MaintenanceCard";

/**
 * Admin settings page — F2.9 account/security + maintenance-mode toggle.
 *
 * Extracted from the old `pages/admin/pages.tsx` barrel during Phase P2
 * (performance) so that visiting `/admin/settings` no longer pulls the
 * 14-page admin barrel chunk. Each admin route now lazy-loads ONLY its
 * own page module.
 */
export function AdminSettingsPage() {
  return <AccountSettings extras={<MaintenanceCard />} />;
}
