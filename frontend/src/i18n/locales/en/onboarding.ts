export const onboarding = {
  dismiss: "Got it",
  patient: {
    title: "Welcome to Pharmy",
    body: "Post a photo of your prescription to get responses from verified pharmacists nearby.",
    cta: "Post your first request",
  },
  pharmacistPending: {
    title: "Awaiting approval",
    body: "Our team is reviewing your pharmacy. You'll be notified as soon as you're approved.",
  },
  pharmacistApproved: {
    title: "You're approved!",
    body: "Browse the feed to find active prescription requests and respond with Yes or No.",
    cta: "Open the feed",
  },
  admin: {
    title: "Welcome, admin",
    body: "Approve pending pharmacists, moderate users, and keep the platform healthy from here.",
    cta: "Review approvals",
  },
} as const;
