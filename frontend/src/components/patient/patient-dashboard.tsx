import { Link } from "react-router-dom";
import {
  Activity,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  History,
  Inbox,
  Plus,
} from "lucide-react";
import type { ComponentType } from "react";
import type { LucideProps } from "lucide-react";

import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { notificationTarget, notificationDisplay } from "@/lib/notifications";
import { useI18n } from "@/i18n";
import { useAuth } from "@/auth";
import { useMarkRead, useNotifications } from "@/hooks/useNotifications";
import type { NotificationRead, PatientDashboard } from "@/types/domain";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";

interface Stat {
  key: "active" | "fulfilled" | "expired";
  label: string;
  value: number;
  icon: ComponentType<LucideProps>;
  tone: string;
  ring: string;
}

interface QuickAction {
  label: string;
  to: string;
  icon: ComponentType<LucideProps>;
  description: string;
}

/** Shared patient dashboard surface (F3.1). */
export interface PatientDashboardViewProps {
  /** /dashboard/patient payload. */
  stats: PatientDashboard;
}

export function PatientDashboardView({ stats }: PatientDashboardViewProps) {
  const { t } = useI18n();
  const statCards: Stat[] = [
    {
      key: "active",
      label: t("patient.dashboard.statActive"),
      value: stats.active_requests,
      icon: Activity,
      tone: "text-primary",
      ring: "bg-primary-50",
    },
    {
      key: "fulfilled",
      label: t("patient.dashboard.statFulfilled"),
      value: stats.fulfilled_requests,
      icon: CheckCircle2,
      tone: "text-success",
      ring: "bg-success/10",
    },
    {
      key: "expired",
      label: t("patient.dashboard.statExpired"),
      value: stats.expired_requests,
      icon: Clock,
      tone: "text-warning",
      ring: "bg-warning/15",
    },
  ];

  const quickActions: QuickAction[] = [
    {
      label: t("patient.dashboard.newRequest"),
      to: "/patient/request/new",
      icon: Plus,
      description: t("patient.dashboard.postPrescription"),
    },
    {
      label: t("patient.dashboard.myRequests"),
      to: "/patient/requests",
      icon: History,
      description: t("patient.dashboard.activeHistory"),
    },
    {
      label: t("patient.dashboard.notifications"),
      to: "/patient/notifications",
      icon: Bell,
      description: t("patient.dashboard.responsesAlerts"),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Empty state for brand-new users */}
      {stats.total_requests === 0 ? (
        <EmptyState
          icon={Inbox}
          title={t("patient.dashboard.emptyTitle")}
          description={t("patient.dashboard.emptyBody")}
          action={
            <Button asChild leftIcon={<Plus className="h-4 w-4" />}>
              <Link to="/patient/request/new">{t("patient.dashboard.emptyCta")}</Link>
            </Button>
          }
        />
      ) : null}

      {/* Stat cards */}
      <section aria-label="Request summary" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {statCards.map((s) => (
          <Card key={s.key} className="animate-fade-in transition-shadow hover:shadow-md">
            <CardContent className="flex items-center gap-4 p-5">
              <span
                className={cn(
                  "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl",
                  s.ring,
                )}
              >
                <s.icon className={cn("h-6 w-6", s.tone)} aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-3xl font-bold tabular-nums leading-none">
                  {s.value}
                </span>
                <span className="mt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {s.label}
                </span>
              </span>
            </CardContent>
          </Card>
        ))}
      </section>

      {/* Quick actions */}
      <section aria-label="Quick actions" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {quickActions.map((a) => (
          <Link
            key={a.to}
            to={a.to}
            className="group flex items-center gap-3 rounded-card border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <a.icon className="h-5 w-5" aria-hidden />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-semibold text-foreground">{a.label}</span>
              <span className="truncate text-xs text-muted-foreground">{a.description}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
          </Link>
        ))}
      </section>

      <RecentNotifications />
    </div>
  );
}

/* --------------------------------------------------- recent notifications */

/** The 4 most-recent notifications, deep-linked on click (F3.1 / F3.12). */
function RecentNotifications() {
  const { role } = useAuth();
  const { t } = useI18n();
  const { data: notifications, isLoading } = useNotifications(4);
  const markRead = useMarkRead();

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Bell className="h-4 w-4" />
            </span>
            {t("patient.dashboard.recentNotifications")}
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link to="/patient/notifications">{t("patient.dashboard.viewAll")}</Link>
          </Button>
        </div>
        <RecentNotificationsList
          notifications={notifications ?? []}
          loading={isLoading}
          role={role}
          onOpen={(n) => {
            // Side effects only — never called during render.
            if (!n.is_read) markRead.mutate(n.id);
          }}
        />
      </CardContent>
    </Card>
  );
}

/** Presentational list used by both the dashboard and the inbox page. */
export function RecentNotificationsList({
  notifications,
  loading,
  onOpen,
  role,
}: {
  notifications: NotificationRead[];
  loading: boolean;
  role: "patient" | "pharmacist" | "admin" | null;
  onOpen: (n: NotificationRead) => void;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">
        {t("patient.dashboard.loading")}
      </div>
    );
  }

  if (notifications.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
        <Bell className="h-6 w-6" aria-hidden />
        <span>{t("notifications.empty")}</span>
      </div>
    );
  }

  return (
    <ul className="flex flex-col">
      {notifications.map((n) => {
        // Compute the deep-link target PURELY (no side effects) during render.
        const target = role ? notificationTarget(n.type, n.message, role) : null;
        const interactive = Boolean(target);
        const display = role ? notificationDisplay(t, n.type, n.message, role) : { title: n.title, message: n.message };
        const handleOpen = () => {
          onOpen(n);
          if (target) navigate(target);
        };
        const body = (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">{display.title}</span>
              {!n.is_read ? <Badge tone="primary">{t("patient.dashboard.newBadge")}</Badge> : null}
            </span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{display.message}</span>
            <span className="text-[11px] text-muted-foreground/80">
              {n.created_at ? formatRelative(n.created_at, locale) : "\u2014"}
            </span>
          </>
        );
        return (
          <li key={n.id}>
            {interactive ? (
              <button
                type="button"
                onClick={handleOpen}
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
