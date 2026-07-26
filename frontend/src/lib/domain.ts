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
  { label: string; tone: Tone; icon: "clock" | "check" | "x" | "ban" }
> = {
  active: { label: "Active", tone: "primary", icon: "clock" },
  // Phase 17 — two-step fulfilment: patient accepted, awaiting pharmacy.
  pending_fulfillment: {
    label: "Pending fulfilment",
    tone: "warning",
    icon: "clock",
  },
  fulfilled: { label: "Fulfilled", tone: "success", icon: "check" },
  expired: { label: "Expired", tone: "warning", icon: "x" },
  cancelled: { label: "Cancelled", tone: "neutral", icon: "ban" },
  pending_manual_review: {
    label: "Under review",
    tone: "info",
    icon: "clock",
  },
  compliance_review_pending: {
    label: "Under review",
    tone: "info",
    icon: "clock",
  },
};

export const USER_ROLE_LABEL: Record<UserRole, string> = {
  patient: "Patient",
  pharmacist: "Pharmacist",
  admin: "Admin",
};

export const USER_STATUS_META: Record<
  UserStatus,
  { label: string; tone: Tone }
> = {
  active: { label: "Active", tone: "success" },
  approved: { label: "Approved", tone: "success" },
  pending: { label: "Pending", tone: "warning" },
  rejected: { label: "Rejected", tone: "danger" },
  suspended: { label: "Suspended", tone: "neutral" },
};

export const RESPONSE_STATUS_META: Record<
  ResponseStatus,
  { label: string; tone: Tone }
> = {
  YES: { label: "Yes", tone: "success" },
  NO: { label: "No", tone: "danger" },
};

/**
 * Request type meta — used by both the create-form tab strip and the
 * pharmacist feed's per-type icon + filter chip. Keys are stable;
 * consumers MUST look up by `requestType` (no fallback to a string
 * literal) so a future third type only needs an entry here.
 */
export const REQUEST_TYPE_META: Record<
  RequestType,
  { label: string; tone: Tone; icon: "pill" | "file-text" }
> = {
  prescription: { label: "Prescription", tone: "info", icon: "file-text" },
  medication: { label: "Medication", tone: "primary", icon: "pill" },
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
  | "nav.photos";

/** Ordered navigation item — consumed by layout nav renderers (sidebar, mobile tab bar). */
export interface NavItem {
  /** i18n key to resolve the display label (use t(item.labelKey)). */
  labelKey: NavLabelKey;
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
    { labelKey: "nav.inbox", to: "/patient/notifications", icon: "bell", badgeKey: "unread" },
    { labelKey: "nav.profile", to: "/patient/profile", icon: "settings" },
  ],
  pharmacist: [
    { labelKey: "nav.feed", to: "/pharmacist/feed", icon: "feed" },
    { labelKey: "nav.responses", to: "/pharmacist/responses", icon: "check-check" },
    { labelKey: "nav.analytics", to: "/pharmacist/analytics", icon: "bar-chart" },
    { labelKey: "nav.profile", to: "/pharmacist/profile", icon: "settings" },
  ],
  admin: [
    { labelKey: "nav.dashboard", to: "/admin", icon: "home" },
    { labelKey: "nav.operations", to: "/admin/operations", icon: "bar-chart" },
    { labelKey: "nav.approvals", to: "/admin/approvals", icon: "user-check", badgeKey: "pending" },
    { labelKey: "nav.pharmacies", to: "/admin/pharmacies", icon: "building" },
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
