export const notifications = {
  title: "Notifications",
  empty: "You're all caught up",
  markRead: "Mark as read",
  markAllRead: "Mark all read",
  open: "Open",
  unreadAria: "Notifications, {count} unread",
  noneAria: "Notifications",
  gate: {
    title: "Notifications are required",
    description:
      "Pharmy needs browser notifications to alert you the moment a prescription is posted or a pharmacy responds — even when the tab is in the background. Enable them to continue.",
    enable: "Enable notifications",
    enabled: "Browser notifications enabled — welcome!",
    blockedTitle: "Notifications are blocked",
    blockedDescription:
      "Pharmy needs notifications to work. They were blocked in this browser, so enable them for this site in your browser settings (site permissions → Notifications → Allow), then come back and check again.",
    retry: "Check again",
  },
  types: {
    response_received_yes: {
      title: "Medication Available",
      message: "A pharmacy responded YES to your request.",
    },
    response_received_no: {
      title: "Medication Unavailable",
      message: "A pharmacy responded NO to your request.",
    },
    new_request: {
      title: "New Medication Request",
      message: "A patient just posted a new prescription request. Check the feed to respond.",
    },
    acceptance_pending_patient: {
      title: "Response accepted",
      message: "You accepted a pharmacy. They'll confirm fulfilment shortly.",
    },
    acceptance_pending_pharmacist: {
      title: "Response accepted",
      message: "The patient accepted your response. Confirm fulfilment once the prescription is ready.",
    },
    fulfillment_confirmed_patient: {
      title: "Request fulfilled",
      message: "The pharmacy confirmed your prescription is fulfilled.",
    },
    fulfillment_confirmed_pharmacist: {
      title: "Request fulfilled",
      message: "You marked the request as fulfilled.",
    },
    fulfillment_reversed_patient: {
      title: "Request reopened",
      message: "The pharmacy reversed the fulfilment. Your request is open again.",
    },
    fulfillment_reversed_pharmacist: {
      title: "Request reopened",
      message: "The patient reversed the fulfilment. The request is open again.",
    },
    acceptance_cancelled_patient: {
      title: "Acceptance cancelled",
      message: "The pharmacy couldn't fulfil your prescription. Your request is open again for other pharmacies.",
    },
    acceptance_cancelled_pharmacist: {
      title: "Acceptance cancelled",
      message: "The patient cancelled their acceptance. The request is open again.",
    },
    request_expired: {
      title: "Request Expired",
      message: "Your medication request has expired.",
    },
    manual_review_approved: {
      title: "Request approved",
      message: "Your prescription request has been approved and is now visible to pharmacies.",
    },
    manual_review_rejected: {
      title: "Request rejected",
      message: "Your request was rejected. Please submit a new photo to try again.",
    },
    manual_review_expired: {
      title: "Request expired",
      message: "Your request has expired. Please submit a new photo to try again.",
    },
    compliance_review_approved: {
      title: "Request approved",
      message: "Your prescription request has been processed and is now visible to pharmacies.",
    },
    compliance_review_rejected: {
      title: "Request rejected",
      message: "Your request was rejected. Please submit a new photo to try again.",
    },
    compliance_review_expired: {
      title: "Request expired",
      message: "Your request has expired. Please submit a new photo to try again.",
    },
    pharmacist_approved: {
      title: "Account Approved",
      message: "Your pharmacist account has been approved. You can now respond to medication requests.",
    },
    pharmacist_rejected: {
      title: "Account Rejected",
      message: "Your pharmacist account has been rejected. Please contact support for more information.",
    },
    account_suspended: {
      title: "Account Suspended",
      message: "Your account has been suspended by an administrator.",
    },
    account_reactivated_patient: {
      title: "Account Reactivated",
      message: "Your account has been reactivated.",
    },
    account_reactivated_pharmacist: {
      title: "Account Reactivated",
      message: "Your account has been reactivated and is pending review.",
    },
    request_deleted_by_admin: {
      title: "Request deleted",
      message: "Your medication request has been deleted by an admin. Contact support if you have questions.",
    },
  },
} as const;
