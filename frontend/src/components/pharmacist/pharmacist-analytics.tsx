import { Link } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { BarChart3, CheckCircle2, Inbox, Percent, TrendingUp } from "lucide-react";
import type { ComponentType } from "react";
import type { LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { notificationTarget, notificationDisplay } from "@/lib/notifications";
import { formatAcceptanceRate, toKpis } from "@/lib/pharmacist";
import type { NotificationRead, PharmacistAnalytics, UserRole } from "@/types/domain";
import { useAuth } from "@/auth";
import { useMarkRead, useNotifications } from "@/hooks/useNotifications";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";

interface Kpi {
  key: "total" | "accepted" | "declined" | "rate";
  label: string;
  value: string;
  icon: ComponentType<LucideProps>;
  tone: string;
  ring: string;
  help?: string;
}

export interface PharmacistAnalyticsViewProps {
  /** GET /analytics/pharmacist payload. */
  analytics: PharmacistAnalytics;
}

/**
 * Pharmacist analytics dashboard surface (F4.7). Responsive KPI cards
 * (total / accepted / declined / acceptance rate) plus a recent-activity feed
 * that reuses the shared notification list + deep-link plumbing.
 */
export function PharmacistAnalyticsView({ analytics }: PharmacistAnalyticsViewProps) {
  const { t } = useI18n();
  const kpis = toKpis(analytics);

  const cards: Kpi[] = [
    {
      key: "total",
      label: t("pharmacist.analytics.totalResponses"),
      value: String(kpis.totalResponses),
      icon: BarChart3,
      tone: "text-primary",
      ring: "bg-primary-50",
    },
    {
      key: "accepted",
      label: t("pharmacist.analytics.accepted"),
      value: String(kpis.acceptedResponses),
      icon: CheckCircle2,
      tone: "text-success",
      ring: "bg-success/10",
    },
    {
      key: "declined",
      label: t("pharmacist.analytics.declined"),
      value: String(kpis.declinedResponses),
      icon: TrendingUp,
      tone: "text-warning",
      ring: "bg-warning/15",
    },
    {
      key: "rate",
      label: t("pharmacist.analytics.acceptanceRate"),
      value: formatAcceptanceRate(kpis.acceptanceRate),
      icon: Percent,
      tone: "text-primary",
      ring: "bg-primary-50",
      help: t("pharmacist.analytics.acceptanceHelp"),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {kpis.totalResponses === 0 ? (
        <EmptyState
          icon={Inbox}
          title={t("pharmacist.analytics.emptyTitle")}
          description={t("pharmacist.analytics.emptyBody")}
          action={
            <Button asChild leftIcon={<BarChart3 className="h-4 w-4" />}>
              <Link to="/pharmacist/feed">{t("pharmacist.feed.respond")}</Link>
            </Button>
          }
        />
      ) : null}

      <section aria-label="Response summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.key}>
            <CardContent className="flex flex-col gap-3 p-5">
              <span
                className={cn(
                  "flex h-20 w-full items-center justify-center rounded-xl",
                  c.ring,
                )}
              >
                <c.icon className={cn("h-10 w-10", c.tone)} aria-hidden />
              </span>
              <span className="text-3xl font-bold tabular-nums leading-none sm:text-4xl">
                {c.value}
              </span>
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {c.label}
              </span>
              {c.help ? (
                <span className="sr-only">{c.help}</span>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <PharmacistRecentActivity />
      </div>
    </div>
  );
}

/* ---------------------------------------------------- recent activity feed */

/** The pharmacist's recent notifications, deep-linked on click (F4.7 / F4.8). */
function PharmacistRecentActivity() {
  const { t } = useI18n();
  const { role } = useAuth();
  const { data: notifications, isLoading } = useNotifications(5);
  const markRead = useMarkRead();

  // ResolveTarget is intentionally a pure function (no state writes) so the
  // child can call it during render without causing a setState-in-render
  // loop. The markRead side-effect runs only when the user actually clicks.
  const resolveTarget = (n: NotificationRead): string | null =>
    role ? notificationTarget(n.type, n.message, role) : null;

  return (
    <Card className="lg:col-span-2">
      <CardContent className="flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">
            {t("pharmacist.analytics.recentActivity")}
          </h2>
        </div>
        <PharmacistActivityList
          notifications={notifications ?? []}
          loading={isLoading}
          role={role}
          onResolveTarget={resolveTarget}
          onSelect={(n) => {
            if (!n.is_read) markRead.mutate(n.id);
          }}
        />
      </CardContent>
    </Card>
  );
}

/** Presentational recent-activity list for the pharmacist dashboard. */
export function PharmacistActivityList({
  notifications,
  loading,
  onResolveTarget,
  onSelect,
  role,
}: {
  notifications: NotificationRead[];
  loading: boolean;
  /**
   * Resolve the navigation target for a notification. MUST be a pure function:
   * never trigger side-effects (mutations, toasts, etc.) when called — the
   * parent may invoke this during render to compute hrefs, and any state
   * write here will produce a "setState during render" infinite loop with
   * React Query's store replay.
   */
  onResolveTarget: (n: NotificationRead) => string | null;
  /**
   * Click handler — only fires from a user gesture, so it's safe to call
   * mutations here (e.g. mark-as-read). Runs BEFORE navigation.
   */
  onSelect?: (n: NotificationRead) => void;
  role: UserRole | null;
}) {
  const navigate = useNavigate();
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }

  if (notifications.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
        <Inbox className="h-6 w-6" aria-hidden />
        <span>{t("pharmacist.analytics.noActivity")}</span>
      </div>
    );
  }

  return (
    <ul className="flex flex-col">
      {notifications.map((n) => {
        const target = role ? onResolveTarget(n) : null;
        const interactive = Boolean(target);
        const handleClick = () => {
          onSelect?.(n);
          if (target) navigate(target);
        };
        const display = role ? notificationDisplay(t, n.type, n.message, role) : { title: n.title, message: n.message };
        const body = (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">{display.title}</span>
              {!n.is_read ? <Badge tone="primary">New</Badge> : null}
            </span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{display.message}</span>
            <span className="text-[11px] text-muted-foreground/80">
              {n.created_at ? formatRelative(n.created_at) : "\u2014"}
            </span>
          </>
        );
        return (
          <li key={n.id}>
            {interactive ? (
              <button
                type="button"
                onClick={handleClick}
                className={cn(
                  "flex w-full flex-col gap-0.5 border-b border-border/60 px-1 py-2.5 text-left transition-colors last:border-b-0",
                  "hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                  !n.is_read && "bg-primary-50/30",
                )}
              >
                {body}
              </button>
            ) : (
              <div
                className={cn(
                  "flex w-full flex-col gap-0.5 border-b border-border/60 px-1 py-2.5 last:border-b-0",
                  !n.is_read && "bg-primary-50/30",
                )}
              >
                {body}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
