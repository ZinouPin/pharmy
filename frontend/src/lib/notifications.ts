/**
 * Notification → display text + deep-link mapping (F2.10 / blueprint §8.3).
 *
 * The backend notification carries a generic `message` in English; the client
 * translates both title and message using the active locale's dictionary.
 * The deep-link target is inferred from `type` and (when present) a request id
 * parsed out of the message.
 */
import type { UserRole } from "@/types/domain";

/** Try to find a UUID-like token inside an arbitrary message string. */
export function extractRequestId(message: string): string | null {
  const match = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(message);
  return match?.[1] ?? null;
}

/**
 * Resolve the localised title and message for a notification.
 * Falls back to the raw backend strings when no translation key is known.
 */
export function notificationDisplay(
  t: (key: string, params?: Record<string, string | number>) => string,
  type: string,
  message: string,
  role: UserRole,
): { title: string; message: string } {
  const suffix = type === "response_received"
    ? (message.includes("YES") ? "yes" : "no")
    : "common";

  const lookup = (key: string) => {
    const fullKey = `notifications.types.${key}`;
    const result = t(fullKey);
    return result !== fullKey ? result : null;
  };

  // response_received: branch by YES/NO in the message
  if (type === "response_received") {
    const variant = message.includes("YES") ? "yes" : "no";
    const titleKey = `response_received_${variant}.title`;
    const msgKey = `response_received_${variant}.message`;
    const title = lookup(titleKey);
    const msg = lookup(msgKey);
    return {
      title: title ?? message.includes("YES") ? "Medication Available" : "Medication Unavailable",
      message: msg ?? message,
    };
  }

  // Types that branch by role
  if (type === "acceptance_pending" || type === "fulfillment_confirmed" || type === "acceptance_cancelled") {
    const titleKey = `${type}_${role}.title`;
    const msgKey = `${type}_${role}.message`;
    const title = lookup(titleKey);
    const msg = lookup(msgKey);
    if (title) return { title, message: msg ?? message };
  }

  if (type === "fulfillment_reversed") {
    // The OTHER party gets the notification; the actor (who clicked undo) does NOT.
    const otherRole = role === "patient" ? "pharmacist" : "patient";
    const titleKey = `fulfillment_reversed_${otherRole}.title`;
    const msgKey = `fulfillment_reversed_${otherRole}.message`;
    const title = lookup(titleKey);
    const msg = lookup(msgKey);
    if (title) return { title, message: msg ?? message };
  }

  if (type === "account_reactivated") {
    const titleKey = `account_reactivated_${role}.title`;
    const msgKey = `account_reactivated_${role}.message`;
    const title = lookup(titleKey);
    const msg = lookup(msgKey);
    if (title) return { title, message: msg ?? message };
  }

  // All other types use the type name directly as the key
  const titleKey = `${type}.title`;
  const msgKey = `${type}.message`;
  const title = lookup(titleKey);
  const msg = lookup(msgKey);
  return {
    title: title ?? message,
    message: msg ?? message,
  };
}

/** Resolve where a notification should deep-link, per role + type. */
export function notificationTarget(
  type: string,
  message: string,
  role: UserRole,
): string | null {
  const requestId = extractRequestId(message);

  switch (type) {
    case "response_received":
    case "request_fulfilled":
    case "request_expired":
      if (role === "patient") {
        return requestId ? `/patient/request/${requestId}` : "/patient/requests";
      }
      if (role === "pharmacist") {
        return requestId ? `/pharmacist/request/${requestId}` : "/pharmacist/responses";
      }
      return null;
    case "acceptance_pending":
    case "fulfillment_confirmed":
    case "fulfillment_reversed":
    case "acceptance_cancelled":
      if (role === "patient") {
        return requestId ? `/patient/request/${requestId}` : "/patient/requests";
      }
      if (role === "pharmacist") {
        return requestId ? `/pharmacist/request/${requestId}` : "/pharmacist/responses";
      }
      return null;
    case "pharmacist_approved":
      return role === "pharmacist" ? "/pharmacist/feed" : null;
    case "new_request":
      return role === "pharmacist" ? "/pharmacist/feed" : null;
    case "pharmacist_rejected":
      return role === "pharmacist" ? "/pharmacist/pending" : null;
    case "account_suspended":
    case "account_reactivated":
      return role === "patient"
        ? "/patient/profile"
        : role === "pharmacist"
          ? "/pharmacist/profile"
          : "/admin/settings";
    case "manual_review_approved":
    case "manual_review_rejected":
    case "manual_review_expired":
    case "compliance_review_approved":
    case "compliance_review_rejected":
    case "compliance_review_expired":
    case "request_deleted_by_admin":
      return role === "patient" ? "/patient/requests" : null;
    default:
      return null;
  }
}
