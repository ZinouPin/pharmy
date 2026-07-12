import { PagePlaceholder } from "@/pages/placeholder";
import { AccountSettings } from "@/features/settings/AccountSettings";
import { OnboardingCard } from "@/components/feedback/onboarding-card";
import { useI18n } from "@/i18n";

export function PharmacistFeedPage() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-6">
      {/* F2.11 — approved-pharmacist feature walkthrough (dismissible). */}
      <OnboardingCard
        id="pharmacist-approved-v1"
        title={t("onboarding.pharmacistApproved.title")}
        body={t("onboarding.pharmacistApproved.body")}
      />
      <PagePlaceholder
        title="Request feed"
        description="Browse anonymous, active prescription requests."
        phase="Phase F4"
        features={[
          "Anonymous cards (no patient identity)",
          "Search + filters (status, date range)",
          "Paginated / infinite scroll",
          "Respond YES/NO from the detail view",
        ]}
      />
    </div>
  );
}

export function PharmacistResponsesPage() {
  return (
    <PagePlaceholder
      title="My responses"
      description="Requests you’ve responded to and their outcomes."
      phase="Phase F4"
      features={[
        "History of your YES/NO responses",
        "Final outcome per request (fulfilled/expired/cancelled)",
        "Lifetime analytics summary",
      ]}
    />
  );
}

export function PharmacistProfilePage() {
  // F2.9 — real account/security settings.
  return <AccountSettings />;
}
