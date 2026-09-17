import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";

import { dashboardApi, keys } from "@/api";
import { toHttpError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { OnboardingCard } from "@/components/feedback/onboarding-card";
import { PatientDashboardView } from "@/components/patient/patient-dashboard";
import { useAuth } from "@/auth";
import { useI18n } from "@/i18n";

/**
 * Patient dashboard (F3.1).
 *
 * Real data via /dashboard/patient. Renders the stat cards, quick actions,
 * recent notifications, and a first-run empty/onboarding state. Replaces the
 * placeholder surface from F1.
 */
export function PatientDashboardPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: keys.dashboard.patient(),
    queryFn: () => dashboardApi.patient(),
    refetchInterval: 15_000,
  });

  if (isLoading) return <LoadingState />;
  if (isError || !data) {
    const httpError = error ? toHttpError(error) : null;
    return (
      <ErrorState
        description="We couldn’t load your dashboard."
        requestId={httpError?.requestId}
        action={
          <button
            onClick={() => void refetch()}
            className="text-sm font-medium text-primary hover:underline"
          >
            Try again
          </button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="dashboard-greeting"
        className="relative overflow-hidden rounded-card border border-border bg-gradient-to-br from-primary/15 via-card to-card p-5 shadow-sm sm:p-6"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -end-10 -top-10 h-32 w-32 rounded-full bg-primary/15 blur-2xl"
        />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h1 id="dashboard-greeting" className="text-2xl font-bold tracking-tight text-foreground">
              {t("patient.dashboard.greeting", { name: user?.name?.split(" ")[0] || "there" })}
            </h1>
            <p className="text-sm text-muted-foreground">{t("patient.dashboard.tagline")}</p>
          </div>
          <Button asChild size="lg" leftIcon={<Plus className="h-4 w-4" />} className="sm:w-auto">
            <Link to="/patient/request/new">{t("patient.dashboard.newRequest")}</Link>
          </Button>
        </div>
      </section>

      {/* First-run onboarding banner (shown once until dismissed). */}
      {data.total_requests === 0 ? (
        <OnboardingCard
          id="patient-welcome-v1"
          title={t("onboarding.patient.title")}
          body={t("onboarding.patient.body")}
          ctaLabel={t("onboarding.patient.cta")}
          ctaTo="/patient/request/new"
        />
      ) : null}

      <PatientDashboardView stats={data} />
    </div>
  );
}
