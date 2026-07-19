/**
 * Notification → deep-link mapping (F2.10 / blueprint §8.3).
 *
 * The backend notification carries a generic `message`; the client infers the
 * target route from `type` and (when present) a request id parsed out of the
 * message. Where no precise id is available, fall back to the relevant list.
 */
import type { UserRole } from "@/types/domain";

/** Try to find a UUID-like token inside an arbitrary message string. */
export function extractRequestId(message: string): string | null {
  const match = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(message);
  return match?.[1] ?? null;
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
      // Patient-side request events.
      if (role === "patient") {
        return requestId ? `/patient/request/${requestId}` : "/patient/requests";
      }
      // Pharmacist who responded to a now-fulfilled request: deep-link to the
      // specific request when its id is in the payload, else the responses list.
      if (role === "pharmacist") {
        return requestId ? `/pharmacist/request/${requestId}` : "/pharmacist/responses";
      }
      return null;
    case "pharmacist_approved":
      return role === "pharmacist" ? "/pharmacist/feed" : null;
    case "new_request":
      // Only pharmacists receive new-request notifications → the public feed.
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
      return role === "patient" ? "/patient/requests" : null;
    case "manual_review_rejected":
      return role === "patient" ? "/patient/requests" : null;
    case "manual_review_expired":
      return role === "patient" ? "/patient/requests" : null;
    default:
      return null;
  }
}
