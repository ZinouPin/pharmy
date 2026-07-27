/**
 * Live Operations Feed for the admin operations dashboard.
 *
 * Renders the historical page of admin events (newest first) and
 * subscribes to the SSE stream for live events. Live events are
 * merged with the historical list (deduplicated by `id`) and
 * prepended so the newest item sits at the top.
 *
 * Infinite scroll via the IntersectionObserver polyfill already
 * installed in `test/setup.ts` (jsdom has no native
 * IntersectionObserver). A sentinel `<div>` at the bottom of the
 * list triggers `onLoadMore` when it scrolls into view, which
 * issues a cursor-paginated fetch.
 *
 * Click on any event navigates to the operations detail page.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  Ban,
  Bot,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileCheck2,
  Pill,
  Pill as PillIcon,
  RefreshCw,
  ShieldCheck,
  UserCheck as UserCheckIcon,
  UserX as UserXIcon,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { useI18n } from "@/i18n";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import type { AdminEvent, AdminEventKind } from "@/types/domain";

export interface LiveOperationsFeedProps {
  events: AdminEvent[];
  hasMore: boolean;
  isLoading: boolean;
  isError: boolean;
  liveConnected: boolean;
  onLoadMore: () => void;
  onRefresh: () => void;
  liveEventCount: number;
  className?: string;
}

const KIND_ICON: Record<AdminEventKind, LucideIcon> = {
  request_created: ClipboardList,
  request_prescription_created: FileCheck2,
  request_medication_created: PillIcon,
  ai_compliance_completed: Bot,
  request_entered_manual_review: Eye,
  request_entered_compliance_review: ShieldCheck,
  manual_review_approved: CheckCircle2,
  manual_review_rejected: XCircle,
  manual_review_expired: Clock,
  compliance_review_approved: CheckCircle2,
  compliance_review_rejected: XCircle,
  compliance_review_expired: Clock,
  pharmacist_response_yes: CheckCircle2,
  pharmacist_response_no: XCircle,
  request_fulfilled: CheckCircle2,
  request_cancelled: Ban,
  request_expired: Clock,
  pharmacist_approved: UserCheckIcon,
  pharmacist_rejected: UserXIcon,
};

const KIND_TONE: Record<AdminEventKind, string> = {
  request_created: "text-info",
  request_prescription_created: "text-info",
  request_medication_created: "text-primary",
  ai_compliance_completed: "text-info",
  request_entered_manual_review: "text-warning",
  request_entered_compliance_review: "text-warning",
  manual_review_approved: "text-success",
  manual_review_rejected: "text-danger",
  manual_review_expired: "text-muted-foreground",
  compliance_review_approved: "text-success",
  compliance_review_rejected: "text-danger",
  compliance_review_expired: "text-muted-foreground",
  pharmacist_response_yes: "text-success",
  pharmacist_response_no: "text-danger",
  request_fulfilled: "text-success",
  request_cancelled: "text-muted-foreground",
  request_expired: "text-muted-foreground",
  pharmacist_approved: "text-success",
  pharmacist_rejected: "text-danger",
};

function relativeTime(iso: string, t: (k: string, vars?: Record<string, string | number>) => string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "\u2014";
  const diff = Math.max(0, now - then) / 1000;
  if (diff < 5) return t("admin.operations.live.justNow");
  if (diff < 60) return t("admin.operations.live.secondsAgo", { s: Math.floor(diff) });
  if (diff < 3600) return t("admin.operations.live.minutesAgo", { m: Math.floor(diff / 60) });
  if (diff < 86400) return t("admin.operations.live.hoursAgo", { h: Math.floor(diff / 3600) });
  if (diff < 86400 * 2) return t("admin.operations.live.yesterday");
  return t("admin.operations.live.daysAgo", { d: Math.floor(diff / 86400) });
}

function absoluteTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export function LiveOperationsFeed({
  events,
  hasMore,
  isLoading,
  isError,
  liveConnected,
  onLoadMore,
  onRefresh,
  liveEventCount,
  className,
}: LiveOperationsFeedProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(handle);
  }, []);

  const visibleEvents = useMemo(() => {
    const seen = new Set<string>();
    const out: AdminEvent[] = [];
    for (const e of events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    }
    return out;
  }, [events]);

  return (
    <Card className={className} data-testid="live-feed">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">
              {t("admin.operations.live.title")}
            </h2>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                liveConnected
                  ? "bg-success/15 text-success"
                  : "bg-muted text-muted-foreground",
              )}
              data-testid="live-feed-status"
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  liveConnected ? "bg-success animate-pulse" : "bg-muted-foreground",
                )}
                aria-hidden
              />
              {liveConnected ? t("admin.operations.live.live") : t("admin.operations.live.offline")}
            </span>
            {liveEventCount > 0 ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                {t("admin.operations.live.liveCount", { count: liveEventCount })}
              </span>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onRefresh}
            aria-label={t("admin.operations.live.refresh")}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>

        {isError ? (
          <div className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
            <AlertCircle className="h-4 w-4" aria-hidden />
            <span>{t("admin.operations.live.error")}</span>
            <Button variant="link" size="sm" onClick={onRefresh}>
              {t("admin.operations.live.retry")}
            </Button>
          </div>
        ) : null}

        {visibleEvents.length === 0 && !isLoading ? (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <Activity className="h-6 w-6 opacity-40" aria-hidden />
            <span>{t("admin.operations.live.empty")}</span>
          </div>
        ) : null}

        <ul className="divide-y" aria-label={t("admin.operations.live.title")}>
          {visibleEvents.map((e) => {
            const Icon = KIND_ICON[e.kind] ?? AlertCircle;
            const tone = KIND_TONE[e.kind] ?? "text-muted-foreground";
            return (
              <li
                key={e.id}
                className="group flex items-start gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <span
                  className={cn(
                    "mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full bg-muted",
                    tone,
                  )}
                  aria-hidden
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (e.request_id) {
                      navigate(`/admin/operations/${e.request_id}`);
                    }
                  }}
                  className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md text-left transition hover:bg-muted/40 focus:bg-muted/40 focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-default disabled:hover:bg-transparent"
                  disabled={!e.request_id}
                  data-testid={`event-${e.id}`}
                >
                  <div className="flex w-full items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {e.title}
                    </span>
                    <span
                      className="flex-none text-xs text-muted-foreground"
                      title={absoluteTime(e.occurred_at)}
                    >
                      {relativeTime(e.occurred_at, t, now)}
                    </span>
                  </div>
                  <span className="line-clamp-1 text-xs text-muted-foreground">
                    {e.description}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {e.request_type ? (
                      <span className="inline-flex items-center gap-1">
                        {e.request_type === "medication" ? (
                          <Pill className="h-3 w-3" aria-hidden />
                        ) : (
                          <ClipboardList className="h-3 w-3" aria-hidden />
                        )}
                        {e.request_type}
                      </span>
                    ) : null}
                    {e.request_id ? (
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px]">
                        {e.request_id.slice(0, 8)}
                      </code>
                    ) : null}
                    {e.pharmacy_name ? (
                      <span className="truncate">· {e.pharmacy_name}</span>
                    ) : null}
                    {e.assigned_pharmacist ? (
                      <span className="truncate">· {e.assigned_pharmacist}</span>
                    ) : null}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        <div
          className="flex h-8 items-center justify-center text-xs text-muted-foreground"
          data-testid="live-feed-sentinel"
        >
          {isLoading ? (
            <span className="inline-flex items-center gap-2">
              <LoadingSpinner size="sm" />
              {t("admin.operations.live.loadingMore")}
            </span>
          ) : hasMore ? (
            <Button variant="link" size="sm" onClick={onLoadMore}>
              {t("admin.operations.live.loadMore")}
            </Button>
          ) : visibleEvents.length > 0 ? (
            <span>{t("admin.operations.live.endOfHistory")}</span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
