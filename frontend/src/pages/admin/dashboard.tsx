import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  UserCheck,
  Users,
} from "lucide-react";
import type { ComponentType } from "react";
import type { LucideProps } from "lucide-react";

import { adminApi, keys } from "@/api";
import { toHttpError } from "@/api/client";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { OnboardingCard } from "@/components/feedback/onboarding-card";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";

interface Stat {
  label: string;
  value: number;
  icon: ComponentType<LucideProps>;
  tone: string;
  href?: string;
  cta?: string;
}

/** Skeleton grid matching the real dashboard layout. */
function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Platform dashboard" description="Health and activity across Pharmy." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-4 rounded" />
              </div>
              <Skeleton className="h-8 w-12" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

/** Admin dashboard — real data via /admin/dashboard with skeletons, error, refresh. */
export function AdminDashboardPage() {
  const { t } = useI18n();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: keys.admin.dashboard(),
    queryFn: () => adminApi.dashboard(),
  });

  if (isLoading && !data) return <DashboardSkeleton />;

  if (isError || !data) {
    const httpError = error ? toHttpError(error) : null;
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Platform dashboard" description="Health and activity across Pharmy." />
        <ErrorState
          description="We couldn't load the platform dashboard."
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
      </div>
    );
  }

  const stats: Stat[] = [
    { label: "Total users", value: data.total_users, icon: Users, tone: "text-primary" },
    { label: "Patients", value: data.total_patients, icon: Users, tone: "text-secondary" },
    { label: "Pharmacists", value: data.total_pharmacists, icon: UserCheck, tone: "text-success" },
    {
      label: "Pending approvals",
      value: data.pending_pharmacists,
      icon: Clock,
      tone: "text-warning",
      href: "/admin/approvals",
      cta: "Review",
    },
    { label: "Active requests", value: data.active_requests, icon: Activity, tone: "text-primary" },
    {
      label: "Fulfilled requests",
      value: data.fulfilled_requests,
      icon: CheckCircle2,
      tone: "text-success",
    },
    {
      label: "Pending reviews",
      value: data.pending_manual_reviews,
      icon: Eye,
      tone: "text-warning",
      href: "/admin/manual-reviews",
      cta: "Moderate",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.dashboard.title")}
        description={t("admin.dashboard.subtitle")}
        actions={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} aria-hidden />}
            onClick={() => void refetch()}
            aria-label="Refresh dashboard"
          >
            Refresh
          </Button>
        }
      />

      {data.pending_pharmacists > 0 ? (
        <OnboardingCard
          id="admin-overview-v1"
          title={t("onboarding.admin.title")}
          body={t("onboarding.admin.body")}
          ctaLabel={`${t("onboarding.admin.cta")} (${data.pending_pharmacists})`}
          ctaTo="/admin/approvals"
        />
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {s.label}
                </span>
                <s.icon className={cn("h-4 w-4", s.tone)} aria-hidden />
              </div>
              <span className="text-2xl font-bold tabular-nums">{s.value}</span>
              {s.href && s.cta ? (
                <Button asChild variant="link" size="sm" className="h-auto justify-start p-0">
                  <Link to={s.href}>{s.cta}</Link>
                </Button>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">{t("admin.dashboard.quickActions")}</p>
            <p className="text-sm text-muted-foreground">{t("admin.dashboard.quickActionsBody")}</p>
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/approvals">Approvals</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/users">Users</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/system">System</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
