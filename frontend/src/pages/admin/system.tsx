import { RefreshCw, Server, Wifi, WifiOff } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { MaintenanceCard } from "@/features/settings/MaintenanceCard";
import { PhotoPurgeCard } from "@/features/settings/PhotoPurgeCard";
import { getLive, getReady } from "@/api/health";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { keys } from "@/api";

/** System health & operations page (F5.9) — /admin/system */
export function AdminSystemPage() {
  const { t } = useI18n();

  const { data: live, isLoading: liveLoading, isError: liveError, refetch: refetchLive } = useQuery({
    queryKey: keys.health.live(),
    queryFn: () => getLive(),
    refetchInterval: 15_000,
  });

  const { data: ready, isLoading: readyLoading, isError: readyError, refetch: refetchReady } = useQuery({
    queryKey: keys.health.ready(),
    queryFn: () => getReady(),
    refetchInterval: 15_000,
  });

  const refreshAll = () => {
    void refetchLive();
    void refetchReady();
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.system.title")}
        description={t("admin.system.subtitle")}
        actions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />} onClick={refreshAll}>
            {t("admin.system.refresh")}
          </Button>
        }
      />

      {/* Liveness */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.system.live")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {liveLoading ? (
            <HealthSkeleton />
          ) : liveError || !live ? (
            <div className="flex items-center gap-2">
              <WifiOff className="h-5 w-5 text-danger" aria-hidden />
              <span className="text-sm text-danger">Unable to check liveness</span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Wifi className="h-5 w-5 text-success" aria-hidden />
              <span className="text-sm font-medium text-success">{t("admin.system.statusOk")}</span>
              <Badge tone="success" variant="soft">{live.status}</Badge>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Readiness */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.system.ready")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {readyLoading ? (
            <HealthSkeleton />
          ) : readyError || !ready ? (
            <div className="flex items-center gap-2">
              <WifiOff className="h-5 w-5 text-danger" aria-hidden />
              <span className="text-sm text-danger">Unable to check readiness</span>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <HealthCheck
                label={t("admin.system.database")}
                value={ready.checks.database}
              />
              <MigrationHealthCheck value={ready.checks.migrations} />
              <SchedulerHealthCheck value={ready.checks.scheduler} />
              <RetentionHealthCheck value={ready.checks.retention} />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Maintenance mode */}
      <MaintenanceCard />

      {/* Photo purge */}
      <PhotoPurgeCard />
    </div>
  );
}

function HealthCheck({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  const isOk = value === "ok" || value === "healthy";

  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 rounded-full",
            isOk ? "bg-success" : "bg-danger",
          )}
          aria-hidden
        />
        <span className="text-sm font-medium">{isOk ? t("admin.system.statusOk") : t("admin.system.statusFail")}</span>
        <Badge tone={isOk ? "success" : "danger"} variant="soft">{value}</Badge>
      </span>
    </div>
  );
}

/**
 * Scheduler-specific readiness card.
 *
 * The shared HealthCheck classifies only "ok"/"healthy" as success, which is
 * correct for the Database and Migrations checks (they return exactly "ok" or
 * the migration head). The Scheduler check is different — see
 * app/services/health_service.py:scheduler_ok — it returns "running",
 * "disabled", or "not running" (plus an "error: ..." fallback). Whitelisting
 * those here keeps the badge honest: green when jobs are firing, neutral when
 * intentionally disabled via env, red when the scheduler is in a fault state.
 * Any unknown string falls through to danger so a future backend regression
 * never silently renders green on this operator surface.
 */

function MigrationHealthCheck({ value }: { value: string }) {
  const { t } = useI18n();
  // A valid Alembic head string is the success case (e.g. "s2t3u4v5w6x7").
  // Error strings from the backend start with known prefixes.
  const isOk = value !== "alembic_version table empty" &&
    !value.startsWith("DB head ") &&
    !value.startsWith("error: ");
  const dotClass = isOk ? "bg-success" : "bg-danger";
  const badgeTone: BadgeProps["tone"] = isOk ? "success" : "danger";

  return (
    <div data-testid="migration-card" className="flex flex-col gap-1 rounded-md border border-border p-3">
      <span className="text-xs font-medium text-muted-foreground">{t("admin.system.migrations")}</span>
      <span className="flex items-center gap-2">
        <span className={cn("h-2 w-2 rounded-full", dotClass)} aria-hidden />
        <span className="text-sm font-medium">{isOk ? t("admin.system.statusOk") : t("admin.system.statusFail")}</span>
        <Badge tone={badgeTone} variant="soft">{value}</Badge>
      </span>
    </div>
  );
}

function SchedulerHealthCheck({ value }: { value: string }) {
  const { t } = useI18n();
  const isRunning = value === "running";
  const isDisabled = value === "disabled";
  const isOk = isRunning || isDisabled;
  const dotClass = isRunning
    ? "bg-success"
    : isDisabled
      ? "bg-muted-foreground"
      : "bg-danger";
  const badgeTone: BadgeProps["tone"] = isRunning
    ? "success"
    : isDisabled
      ? "neutral"
      : "danger";

  return (
    <div data-testid="scheduler-card" className="flex flex-col gap-1 rounded-md border border-border p-3">
      <span className="text-xs font-medium text-muted-foreground">{t("admin.system.scheduler")}</span>
      <span className="flex items-center gap-2">
        <span className={cn("h-2 w-2 rounded-full", dotClass)} aria-hidden />
        <span className="text-sm font-medium">{isOk ? t("admin.system.statusOk") : t("admin.system.statusFail")}</span>
        <Badge tone={badgeTone} variant="soft">{value}</Badge>
      </span>
    </div>
  );
}

/**
 * Retention-sweep readiness card.
 *
 * Wire format (see backend/app/services/health_service.py:retention_ok):
 *   * "ok (5 files 8h ago)"       — sweep ran, count + last-run age
 *   * "next_sweep_in:<seconds>"   — sweep enabled but never ran yet
 *                                   (fresh process / fresh deploy). Healthy;
 *                                   not a fault. Badge shows a friendly
 *                                   "Next sweep in X" message.
 *   * "disabled"                  — sweep is off via env. Valid config.
 *   * "no_sweep_yet"              — past the first scheduled tick but the
 *                                   sweep has not run yet. Real fault; the
 *                                   scheduler tick is overdue.
 *   * "error: ..."                — sweep itself raised. Real fault.
 */
function RetentionHealthCheck({ value }: { value: string }) {
  const { t } = useI18n();

  const isOk = value.startsWith("ok");
  const isNextSweepIn = value.startsWith("next_sweep_in:");
  const isDisabled = value === "disabled";
  const isHealthy = isOk || isNextSweepIn || isDisabled;

  const dotClass = isOk || isNextSweepIn
    ? "bg-success"
    : isDisabled
      ? "bg-muted-foreground"
      : "bg-danger";
  const badgeTone: BadgeProps["tone"] = isOk
    ? "success"
    : isNextSweepIn
      ? "success"
      : isDisabled
        ? "neutral"
        : "danger";

  // Human-friendly badge label for the "next sweep in" marker.
  const badgeLabel = isNextSweepIn
    ? t("admin.system.nextSweepIn", {
        when: formatNextSweepIn(value.slice("next_sweep_in:".length)),
      })
    : value;

  return (
    <div data-testid="retention-card" className="flex flex-col gap-1 rounded-md border border-border p-3">
      <span className="text-xs font-medium text-muted-foreground">{t("admin.system.retention")}</span>
      <span className="flex items-center gap-2">
        <span className={cn("h-2 w-2 rounded-full", dotClass)} aria-hidden />
        <span className="text-sm font-medium">{isHealthy ? t("admin.system.statusOk") : t("admin.system.statusFail")}</span>
        <Badge tone={badgeTone} variant="soft">{badgeLabel}</Badge>
      </span>
    </div>
  );
}

/**
 * Format a seconds-until-next-sweep value as a compact "Xh Ym" / "Ym" / "Xs"
 * label. Mirrors the style of ``formatCountdown`` in ``lib/time.ts`` so the
 * card reads consistently with other countdowns on the platform.
 *
 * Negative or non-numeric input renders as "" — the caller falls back to
 * the raw marker so a corrupt wire value is visible to the operator.
 */
function formatNextSweepIn(raw: string): string {
  const seconds = Number.parseInt(raw, 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    return `${m}m`;
  }
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function HealthSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-5 rounded" />
        <Skeleton className="h-4 w-24" />
      </div>
    </div>
  );
}
