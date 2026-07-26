import { AccountSettings } from "@/features/settings/AccountSettings";
import { MaintenanceCard } from "@/features/settings/MaintenanceCard";
import { AdminApprovalsPage } from "@/pages/admin/approvals";
import { AdminAuditPage } from "@/pages/admin/audit";
import { AdminComplianceReviewDetailPage } from "@/pages/admin/compliance-review-detail";
import { AdminComplianceReviewsListPage } from "@/pages/admin/compliance-reviews-list";
import { AdminManualReviewDetailPage } from "@/pages/admin/manual-review-detail";
import { AdminManualReviewsListPage } from "@/pages/admin/manual-reviews-list";
import { AdminNotificationsPage } from "@/pages/admin/notifications";
import { AdminOperationsPage } from "@/pages/admin/operations";
import { AdminOperationsRequestDetailPage } from "@/pages/admin/operations-detail";
import { AdminPharmaciesPage } from "@/pages/admin/pharmacies";
import { AdminPhotosPage } from "@/pages/admin/photos";
import { AdminPharmacistDetailPage } from "@/pages/admin/pharmacist-detail";
import { AdminSystemPage } from "@/pages/admin/system";
import { AdminUsersPage } from "@/pages/admin/users";
import { AdminUserDetailPage } from "@/pages/admin/user-detail";

// Barrel of all admin page components, consumed via lazy AdminPage helper in routes/index.tsx
export { AdminApprovalsPage };
export { AdminAuditPage };
export { AdminComplianceReviewDetailPage };
export { AdminComplianceReviewsListPage };
export { AdminManualReviewDetailPage };
export { AdminManualReviewsListPage };
export { AdminNotificationsPage };
export { AdminOperationsPage };
export { AdminOperationsRequestDetailPage };
export { AdminPharmaciesPage };
export { AdminPhotosPage };
export { AdminPharmacistDetailPage };
export { AdminSystemPage };
export { AdminUsersPage };
export { AdminUserDetailPage };

export function AdminSettingsPage() {
  // F2.9 — account/security + maintenance toggle (backend fully supports it).
  return <AccountSettings extras={<MaintenanceCard />} />;
}
