import { AccountSettings } from "@/features/settings/AccountSettings";
import { MaintenanceCard } from "@/features/settings/MaintenanceCard";
import { AdminApprovalsPage } from "@/pages/admin/approvals";
import { AdminAuditPage } from "@/pages/admin/audit";
import { AdminNotificationsPage } from "@/pages/admin/notifications";
import { AdminPharmaciesPage } from "@/pages/admin/pharmacies";
import { AdminPharmacistDetailPage } from "@/pages/admin/pharmacist-detail";
import { AdminSystemPage } from "@/pages/admin/system";
import { AdminUsersPage } from "@/pages/admin/users";
import { AdminUserDetailPage } from "@/pages/admin/user-detail";

// Barrel of all admin page components, consumed via lazy AdminPage helper in routes/index.tsx
export { AdminApprovalsPage };
export { AdminPharmaciesPage };
export { AdminUsersPage };
export { AdminAuditPage };
export { AdminNotificationsPage };
export { AdminPharmacistDetailPage };
export { AdminSystemPage };
export { AdminUserDetailPage };

export function AdminSettingsPage() {
  // F2.9 — account/security + maintenance toggle (backend fully supports it).
  return <AccountSettings extras={<MaintenanceCard />} />;
}
