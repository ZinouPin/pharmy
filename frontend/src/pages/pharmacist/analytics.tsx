import { useQuery } from "@tanstack/react-query";

import { analyticsApi, keys } from "@/api";
import { toHttpError } from "@/api/client";
import { PageHeader } from "@/components/layout/page-header";
import { LoadingState } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { PharmacistAnalyticsView } from "@/components/pharmacist/pharmacist-analytics";
import { useI18n } from "@/i18n";

/**
 * Pharmacist analytics dashboard (F4.7) — route /pharmacist/analytics.
 *
 * This is the pharmacist's "dashboard" surface: lifetime response KPIs
 * (GET /analytics/pharmacist) plus recent activity. The spec's
 * /pharmacist/dashboard maps here because the shell is feed-centric and the
 * only aggregate analytics endpoint is /analytics/pharmacist.
 */
export function PharmacistAnalyticsPage() {
  const { t } = useI18n();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: keys.analytics.pharmacist(),
    queryFn: () => analyticsApi.pharmacist(),
    staleTime: 60_000,
    refetchInterval: 30_000,
  });

  if (isLoading) return <LoadingState />;
  if (isError || !data) {
    const httpError = error ? toHttpError(error) : null;
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("pharmacist.analytics.title")} />
        <ErrorState
          description={httpError?.message ?? t("errors.generic")}
          requestId={httpError?.requestId}
          action={
            <button
              onClick={() => void refetch()}
              className="text-sm font-medium text-primary hover:underline"
            >
              {t("common.retry")}
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("pharmacist.analytics.title")}
        description={t("pharmacist.analytics.subtitle")}
      />
      <PharmacistAnalyticsView analytics={data} />
    </div>
  );
}
