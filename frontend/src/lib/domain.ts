/**
 * Domain display helpers — labels, colors, and ordering for the union types
 * declared in types/domain.ts. Keeping these centralized lets components stay
 * dumb (no magic strings).
 */
import type {
  RequestStatus,
  RequestType,
  ResponseStatus,
  UserRole,
  UserStatus,
} from "@/types/domain";

/* Tailwind needs literal class strings to include them in the build, so we
 * spell out full classes here rather than constructing them dynamically. */

type Tone =
  | "primary"
  | "success"
  | "warning"
  | "danger"
  | "neutral"
  | "secondary"
  | "info";

export const REQUEST_STATUS_META: Record<
  RequestStatus,
  { labelKey: string; tone: Tone; icon: "clock" | "check" | "x" | "ban" }
> = {
  active: { labelKey: "status.active", tone: "primary", icon: "clock" },
  pending_fulfillment: {
    labelKey: "status.pendingFulfillment",
    tone: "warning",
    icon: "clock",
  },
  fulfilled: { labelKey: "status.fulfilled", tone: "success", icon: "check" },
  expired: { labelKey: "status.expired", tone: "warning", icon: "x" },
  cancelled: { labelKey: "status.cancelled", tone: "neutral", icon: "ban" },
  pending_manual_review: {
    labelKey: "status.pendingManualReview",
    tone: "info",
    icon: "clock",
  },
  compliance_review_pending: {
    labelKey: "status.complianceReviewPending",
    tone: "info",
    icon: "clock",
  },
};

export const USER_ROLE_LABEL_KEY: Record<UserRole, string> = {
  patient: "roles.patient",
  pharmacist: "roles.pharmacist",
  admin: "roles.admin",
};

export const USER_STATUS_META: Record<
  UserStatus,
  { labelKey: string; tone: Tone }
> = {
  active: { labelKey: "status.active", tone: "success" },
  approved: { labelKey: "status.approved", tone: "success" },
  pending: { labelKey: "status.pending", tone: "warning" },
  rejected: { labelKey: "status.rejected", tone: "danger" },
  suspended: { labelKey: "status.suspended", tone: "neutral" },
};

export const RESPONSE_STATUS_META: Record<
  ResponseStatus,
  { labelKey: string; tone: Tone }
> = {
  YES: { labelKey: "status.yes", tone: "success" },
  NO: { labelKey: "status.no", tone: "danger" },
};

/**
 * Request type meta — used by both the create-form tab strip and the
 * pharmacist feed's per-type icon + filter chip. Keys are stable;
 * consumers MUST look up by `requestType` (no fallback to a string
 * literal) so a future third type only needs an entry here.
 */
export const REQUEST_TYPE_META: Record<
  RequestType,
  { labelKey: string; tone: Tone; icon: "pill" | "file-text" }
> = {
  prescription: { labelKey: "requestType.prescription", tone: "info", icon: "file-text" },
  medication: { labelKey: "requestType.medication", tone: "primary", icon: "pill" },
};

/** Home route per role — used by login success + guards. */
export const ROLE_HOME: Record<UserRole, string> = {
  patient: "/patient/dashboard",
  pharmacist: "/pharmacist/feed",
  admin: "/admin",
};

/** i18n dot-path keys for nav item labels. Every entry in ROLE_NAV maps to one of these. */
export type NavLabelKey =
  | "nav.home"
  | "nav.dashboard"
  | "nav.new"
  | "nav.history"
  | "nav.inbox"
  | "nav.feed"
  | "nav.responses"
  | "nav.analytics"
  | "nav.exchange"
  | "nav.profile"
  | "nav.settings"
  | "nav.approvals"
  | "nav.operations"
  | "nav.pharmacies"
  | "nav.manualReviews"
  | "nav.complianceReviews"
  | "nav.system"
  | "nav.users"
  | "nav.audit"
  | "nav.photos"
  | "nav.openServices"
  | "nav.openServicesShort";

/** Ordered navigation item — consumed by layout nav renderers (sidebar, mobile tab bar). */
export interface NavItem {
  /** i18n key to resolve the display label (use t(item.labelKey)). */
  labelKey: NavLabelKey;
  /**
   * Optional short label for the cramped mobile bottom tab bar (5 × ~64px
   * tabs at 320px). The sidebar and aria-labels always use `labelKey`;
   * only `MobileNavItem` in app-shell.tsx reads this. Keep translations
   * short (single word) so the tab never wraps to two lines.
   */
  shortLabelKey?: NavLabelKey;
  to: string;
  icon:
    | "home"
    | "plus"
    | "history"
    | "bell"
    | "settings"
    | "feed"
    | "check-check"
    | "shield"
    | "users"
    | "scroll"
    | "user-check"
    | "bar-chart"
    | "building"
    | "eye"
    | "shield-check"
    | "image";
  badgeKey?: "unread" | "pending";
}

export const ROLE_NAV: Record<UserRole, NavItem[]> = {
  patient: [
    { labelKey: "nav.home", to: "/patient/dashboard", icon: "home" },
    { labelKey: "nav.new", to: "/patient/request/new", icon: "plus" },
    { labelKey: "nav.history", to: "/patient/requests", icon: "history" },
    { labelKey: "nav.openServices", shortLabelKey: "nav.openServicesShort", to: "/patient/open-services", icon: "building" },
    { labelKey: "nav.profile", to: "/patient/profile", icon: "settings" },
    { labelKey: "nav.inbox", to: "/patient/notifications", icon: "bell", badgeKey: "unread" },
  ],
  pharmacist: [
    { labelKey: "nav.feed", to: "/pharmacist/feed", icon: "feed" },
    { labelKey: "nav.responses", to: "/pharmacist/responses", icon: "check-check" },
    { labelKey: "nav.exchange", to: "/pharmacist/exchange", icon: "building" },
    { labelKey: "nav.analytics", to: "/pharmacist/analytics", icon: "bar-chart" },
    { labelKey: "nav.profile", to: "/pharmacist/profile", icon: "settings" },
  ],
  admin: [
    { labelKey: "nav.dashboard", to: "/admin", icon: "home" },
    { labelKey: "nav.operations", to: "/admin/operations", icon: "bar-chart" },
    { labelKey: "nav.approvals", to: "/admin/approvals", icon: "user-check", badgeKey: "pending" },
    { labelKey: "nav.pharmacies", to: "/admin/pharmacies", icon: "building" },
    { labelKey: "nav.openServices", to: "/admin/open-services", icon: "feed" },
    { labelKey: "nav.photos", to: "/admin/photos", icon: "image" },
    { labelKey: "nav.manualReviews", to: "/admin/manual-reviews", icon: "eye" },
    { labelKey: "nav.complianceReviews", to: "/admin/compliance-reviews", icon: "shield-check" },
    { labelKey: "nav.users", to: "/admin/users", icon: "users" },
    { labelKey: "nav.audit", to: "/admin/audit", icon: "scroll" },
    { labelKey: "nav.system", to: "/admin/system", icon: "shield" },
    { labelKey: "nav.inbox", to: "/admin/notifications", icon: "bell", badgeKey: "unread" },
    { labelKey: "nav.settings", to: "/admin/settings", icon: "settings" },
  ],
};
