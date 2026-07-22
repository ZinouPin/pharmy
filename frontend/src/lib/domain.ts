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

/** Ordered navigation by role (label + route), used by layouts. */
export interface NavItem {
  label: string;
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
    | "shield-check";
  badgeKey?: "unread" | "pending";
}

export const ROLE_NAV: Record<UserRole, NavItem[]> = {
  patient: [
    { label: "Home", to: "/patient/dashboard", icon: "home" },
    { label: "New", to: "/patient/request/new", icon: "plus" },
    { label: "History", to: "/patient/requests", icon: "history" },
    { label: "Inbox", to: "/patient/notifications", icon: "bell", badgeKey: "unread" },
    { label: "Profile", to: "/patient/profile", icon: "settings" },
  ],
  pharmacist: [
    { label: "Feed", to: "/pharmacist/feed", icon: "feed" },
    { label: "Responses", to: "/pharmacist/responses", icon: "check-check" },
    { label: "Analytics", to: "/pharmacist/analytics", icon: "bar-chart" },
    { label: "Profile", to: "/pharmacist/profile", icon: "settings" },
  ],
  admin: [
    { label: "Dashboard", to: "/admin", icon: "home" },
    { label: "Operations", to: "/admin/operations", icon: "bar-chart" },
    { label: "Approvals", to: "/admin/approvals", icon: "user-check", badgeKey: "pending" },
    { label: "Pharmacies", to: "/admin/pharmacies", icon: "building" },
    { label: "Reviews", to: "/admin/manual-reviews", icon: "eye" },
    { label: "Compliance", to: "/admin/compliance-reviews", icon: "shield-check" },
    { label: "Users", to: "/admin/users", icon: "users" },
    { label: "Audit", to: "/admin/audit", icon: "scroll" },
    { label: "System", to: "/admin/system", icon: "shield" },
    { label: "Inbox", to: "/admin/notifications", icon: "bell", badgeKey: "unread" },
    { label: "Settings", to: "/admin/settings", icon: "settings" },
  ],
};
