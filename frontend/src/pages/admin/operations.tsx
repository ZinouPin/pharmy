/**
 * Admin Operations & Analytics Dashboard page (F10).
 *
 * Composes:
 *   * System health row (8 health cards + queue sizes + perf metrics)
 *   * KPI cards row (10 KPIs)
 *   * Daily request trend (LineChart) + Performance metrics
 *   * AI compliance analytics
 *   * Live Operations Feed (real-time SSE)
 *   * Top pharmacies leaderboard
 *   * Filterable "Every Request" table
 *
 * All data comes from `useAdminOperations` hooks. Live events flow
 * into local state (merged with the historical page) and trigger a
 * cache invalidation of the events query for a server-authoritative
 * refresh every 15 s.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Filter,
  Pill,
  RefreshCw,
  TrendingUp,
  Users,
} from "lucide-react";

import { adminOperationsApi, keys, toHttpError } from "@/api";
import {
  useAdminOperationsDashboard,
  useAdminOperationsEvents,
  useAdminOperationsHealth,
  useAdminOperationsRequests,
  useAdminOperationsTopPharmacies,
} from "@/hooks/useAdminOperations";
import { AdminEventStream } from "@/sse/adminEventsSse";
import type {
  AdminEvent,
  OperationsSort,
  TopPharmaciesSortBy,
} from "@/types/domain";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardStatCard } from "@/components/composite/DashboardStatCard";
import { DataTable, type Column } from "@/components/composite/DataTable";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/layout/page-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingSpinner } from "@/components/ui/spinner";
import { formatDateTime, formatRelative } from "@/lib/time";
import { cn } from "@/lib/cn";

import { AdminLineChart } from "@/components/admin/LineChart";
import { HealthGrid, HealthMetric } from "@/components/admin/HealthGrid";
import { LiveOperationsFeed } from "@/components/admin/LiveOperationsFeed";

// ============================================================================
// helpers
// ============================================================================

const DAY_MS = 24 * 60 * 60 * 1000;

function dateNDaysAgoIso(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

function nowIso(): string {
  return new Date().toISOString();
}

function formatSeconds(s: number | null | undefined): string {
  if (s == null) return "—";
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(0)}m`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

function formatPct(p: number | null | undefined): string {
  if (p == null) return "—";
  return `${(p * 100).toFixed(1)}%`;
}

const STATUS_OPTIONS = [
  { label: "All statuses", value: "" },
  { label: "Active", value: "active" },
  { label: "Pending fulfilment", value: "pending_fulfillment" },
  { label: "Fulfilled", value: "fulfilled" },
  { label: "Expired", value: "expired" },
  { label: "Cancelled", value: "cancelled" },
  { label: "Under manual review", value: "pending_manual_review" },
  { label: "Under compliance review", value: "compliance_review_pending" },
];

const TYPE_OPTIONS = [
  { label: "All types", value: "" },
  { label: "Prescription", value: "prescription" },
  { label: "Medication", value: "medication" },
];

const SORT_OPTIONS = [
  { label: "Newest first", value: "created_at_desc" },
  { label: "Oldest first", value: "created_at_asc" },
  { label: "Status (A→Z)", value: "status_asc" },
];

const LEADERBOARD_SORT_OPTIONS = [
  { label: "Most responses", value: "volume" },
  { label: "Highest fulfillment", value: "fulfillment_rate" },
  { label: "Fastest response", value: "speed" },
  { label: "Highest acceptance", value: "acceptance_rate" },
];

function FilterSelect<T extends string>({
  value,
  onChange,
  options,
  ...rest
}: {
  value: T;
  onChange: (v: T) => void;
  options: { label: string; value: T }[];
  "aria-label"?: string;
}) {
  return (
    <Select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      {...rest}
    >
      {options.map((o) => (
        <option key={o.value || "__all__"} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

// ============================================================================
// SSE bridge
// ============================================================================

function useAdminEventsStream({
  onEvent,
}: {
  onEvent: (e: AdminEvent) => void;
}) {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const stream = new AdminEventStream({
      url: adminOperationsApi.eventsStreamUrl(),
      onConnected: () => setConnected(true),
      onDisconnected: () => setConnected(false),
      onEvent: (msg) => {
        if (
          msg.type === "admin_event" &&
          msg.payload &&
          typeof msg.payload === "object"
        ) {
          onEvent(msg.payload as unknown as AdminEvent);
        }
      },
    });
    stream.start();
    return () => stream.stop();
  }, [onEvent]);
  return { connected };
}

// ============================================================================
// Page
// ============================================================================

const PAGE_SIZE = 10;

export function AdminOperationsPage() {
  const queryClient = useQueryClient();

  // -------- list filters ----------------------------------------------
  const [requestType, setRequestType] = useState<"prescription" | "medication" | "">(
    "",
  );
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [sort, setSort] = useState<OperationsSort>("created_at_desc");
  const [pageOffset, setPageOffset] = useState<number>(0);

  // -------- events cursor + live buffer + pagination ------------------
  const [liveEvents, setLiveEvents] = useState<AdminEvent[]>([]);
  const [moreEvents, setMoreEvents] = useState<AdminEvent[]>([]);
  const [moreCursor, setMoreCursor] = useState<string | null | undefined>(undefined);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<Error | null>(null);
  const handleLiveEvent = useMemo(
    () => (e: AdminEvent) => {
      setLiveEvents((prev) => {
        const next = [e, ...prev.filter((p) => p.id !== e.id)];
        return next.slice(0, 25);
      });
      // Invalidate the admin operations prefix on every event so the
      // dashboard KPIs, request list, and leaderboard refresh in real
      // time instead of waiting for the 15s poll.
      void queryClient.invalidateQueries({
        queryKey: keys.admin.operations.all,
        exact: false,
      });
    },
    [queryClient],
  );
  const { connected: liveConnected } = useAdminEventsStream({
    onEvent: handleLiveEvent,
  });

  // -------- leaderboard sort ------------------------------------------
  const [leaderboardSortBy, setLeaderboardSortBy] =
    useState<TopPharmaciesSortBy>("volume");

  // -------- queries ----------------------------------------------------
  // Date window computed once on mount.  NEVER inline fresh ISO strings
  // here — every re-render would produce a new query key, discard the
  // previous data, and cause the KPI cards to flicker to `?? 0`.
  const dashboardFilters = useMemo(
    () => ({
      dateFrom: dateNDaysAgoIso(30),
      dateTo: nowIso(),
    }),
    [],
  );
  const dashboardQuery = useAdminOperationsDashboard(dashboardFilters);
  const requestsQuery = useAdminOperationsRequests({
    requestType: requestType || undefined,
    statuses: statusFilter ? [statusFilter] : undefined,
    search: search || undefined,
    sort,
    limit: PAGE_SIZE,
    offset: pageOffset,
  });
  const topPharmaciesQuery = useAdminOperationsTopPharmacies({
    sortBy: leaderboardSortBy,
    limit: 10,
  });
  const eventsQuery = useAdminOperationsEvents({ limit: 5 });
  const healthQuery = useAdminOperationsHealth();

  // Initialise the pagination cursor from the first page (once).
  // After the first "load more", the cursor is driven by responses from
  // the onLoadMore calls, NOT by the 15s refetch of the first page.
  useEffect(() => {
    if (eventsQuery.data && moreCursor === undefined) {
      setMoreCursor(eventsQuery.data.next_cursor ?? null);
    }
  }, [eventsQuery.data, moreCursor]);

  // -------- pagination -------------------------------------------------
  const onLoadMore = useCallback(() => {
    const cursor = moreCursor;
    if (!cursor || isLoadingMore) return;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    adminOperationsApi
      .listEvents({ cursor, limit: 5 })
      .then((res) => {
        setMoreEvents((prev) => [...prev, ...res.items]);
        setMoreCursor(res.next_cursor ?? null);
      })
      .catch((err) => {
        setLoadMoreError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        setIsLoadingMore(false);
      });
  }, [moreCursor, isLoadingMore]);

  // -------- derived state --------------------------------------------
  const mergedEvents: AdminEvent[] = useMemo(() => {
    const ids = new Set<string>();
    const out: AdminEvent[] = [];
    for (const e of liveEvents) {
      if (!ids.has(e.id)) { ids.add(e.id); out.push(e); }
    }
    for (const e of eventsQuery.data?.items ?? []) {
      if (!ids.has(e.id)) { ids.add(e.id); out.push(e); }
    }
    for (const e of moreEvents) {
      if (!ids.has(e.id)) { ids.add(e.id); out.push(e); }
    }
    out.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    return out;
  }, [eventsQuery.data, liveEvents, moreEvents]);

  const requestColumns: Column<
    NonNullable<typeof requestsQuery.data>["items"][number]
  >[] = useMemo(
    () => [
      {
        header: "Type",
        cell: (r) => (
          <span className="inline-flex items-center gap-1.5 text-xs">
            {r.request_type === "medication" ? (
              <Pill className="h-3.5 w-3.5 text-primary" aria-hidden />
            ) : (
              <ClipboardList className="h-3.5 w-3.5 text-info" aria-hidden />
            )}
            <span className="capitalize">{r.request_type}</span>
          </span>
        ),
      },
      {
        header: "Status",
        cell: (r) => (
          <span className="font-medium capitalize">
            {r.status.replace(/_/g, " ")}
          </span>
        ),
      },
      {
        header: "Patient",
        cell: (r) => (
          <div className="flex flex-col">
            <span className="text-sm">{r.patient_name ?? "—"}</span>
            <span className="text-xs text-muted-foreground font-mono">
              {r.patient_id.slice(0, 8)}
            </span>
          </div>
        ),
      },
      {
        header: "Responses",
        cell: (r) => (
          <span className="tabular-nums text-sm">{r.response_count}</span>
        ),
        headClassName: "text-right",
        cellClassName: "text-right",
      },
      {
        header: "Created",
        cell: (r) => (
          <span
            className="text-xs text-muted-foreground"
            title={formatDateTime(r.created_at)}
          >
            {formatRelative(r.created_at)}
          </span>
        ),
      },
    ],
    [],
  );

  // -------- refresh handler ------------------------------------------
  const refreshAll = () => {
    setPageOffset(0);
    setLiveEvents([]);
    setMoreEvents([]);
    setMoreCursor(undefined);
    void queryClient.invalidateQueries({
      queryKey: keys.admin.operations.all,
      exact: false,
    });
  };

  if (dashboardQuery.isError) {
    const httpError = dashboardQuery.error
      ? toHttpError(dashboardQuery.error)
      : null;
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Operations dashboard"
          description="Live view of every request on the platform."
        />
        <ErrorState
          description="We couldn't load the operations dashboard."
          requestId={httpError?.requestId}
          action={
            <button
              onClick={() => void dashboardQuery.refetch()}
              className="text-sm font-medium text-primary hover:underline"
            >
              Try again
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Operations dashboard"
        description="Live view of every request, every pharmacy, every event on the platform."
        actions={
          <Button
            variant="outline"
            size="sm"
            leftIcon={
              <RefreshCw
                className={cn(
                  "h-4 w-4",
                  (dashboardQuery.isFetching || healthQuery.isFetching) &&
                    "animate-spin",
                )}
                aria-hidden
              />
            }
            onClick={refreshAll}
          >
            Refresh
          </Button>
        }
      />

      {/* ===== System health row ================================== */}
      <section aria-labelledby="health-heading">
        <div className="mb-3 flex items-end justify-between">
          <h2
            id="health-heading"
            className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
          >
            System health
          </h2>
          <span className="text-xs text-muted-foreground">
            {healthQuery.data
              ? `Snapshot ${formatRelative(healthQuery.data.snapshot_at)}`
              : "—"}
          </span>
        </div>
        {healthQuery.isLoading && !healthQuery.data ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="p-4">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="mt-2 h-6 w-16" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : healthQuery.data ? (
          <>
            <HealthGrid cards={healthQuery.data.cards} />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <HealthMetric
                label="Active pharmacists"
                value={healthQuery.data.active_pharmacists}
                icon={Users}
                tone="healthy"
              />
              <HealthMetric
                label="Active users"
                value={healthQuery.data.active_users}
                icon={Activity}
                tone="healthy"
              />
              <HealthMetric
                label="Manual review queue"
                value={healthQuery.data.queue_pending_manual_reviews}
                icon={Clock}
                tone={
                  healthQuery.data.queue_pending_manual_reviews > 0
                    ? "warning"
                    : "healthy"
                }
              />
              <HealthMetric
                label="Compliance review queue"
                value={healthQuery.data.queue_pending_compliance_reviews}
                icon={AlertCircle}
                tone={
                  healthQuery.data.queue_pending_compliance_reviews > 0
                    ? "warning"
                    : "healthy"
                }
              />
              <HealthMetric
                label="Unassigned requests"
                value={healthQuery.data.queue_unassigned_active}
                icon={ClipboardList}
                tone={
                  healthQuery.data.queue_unassigned_active > 0
                    ? "warning"
                    : "healthy"
                }
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-2">
              <HealthMetric
                label="Avg API response (ms)"
                value={
                  healthQuery.data.avg_api_response_ms != null
                    ? healthQuery.data.avg_api_response_ms.toFixed(0)
                    : "—"
                }
                icon={TrendingUp}
                tone={
                  healthQuery.data.avg_api_response_ms == null
                    ? "unknown"
                    : healthQuery.data.avg_api_response_ms > 500
                      ? "warning"
                      : "healthy"
                }
              />
              <HealthMetric
                label="Error rate (24h)"
                value={
                  healthQuery.data.error_rate_24h != null
                    ? formatPct(healthQuery.data.error_rate_24h)
                    : "—"
                }
                icon={Activity}
                tone={
                  healthQuery.data.error_rate_24h == null
                    ? "unknown"
                    : healthQuery.data.error_rate_24h > 0.01
                      ? "critical"
                      : "healthy"
                }
              />
            </div>
          </>
        ) : null}
      </section>

      {/* ===== KPI cards ========================================== */}
      <section aria-labelledby="kpis-heading">
        <h2
          id="kpis-heading"
          className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Key performance indicators
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <DashboardStatCard
            label="Total prescriptions"
            value={dashboardQuery.data?.kpis.total_prescription_requests ?? 0}
            icon={ClipboardList}
            tone="info"
          />
          <DashboardStatCard
            label="Total medications"
            value={dashboardQuery.data?.kpis.total_medication_requests ?? 0}
            icon={Pill}
            tone="primary"
          />
          <DashboardStatCard
            label="Pending"
            value={dashboardQuery.data?.kpis.pending_requests ?? 0}
            icon={Clock}
            tone="warning"
          />
          <DashboardStatCard
            label="Fulfilled"
            value={dashboardQuery.data?.kpis.fulfilled_requests ?? 0}
            icon={CheckCircle2}
            tone="success"
          />
          <DashboardStatCard
            label="Compliance review"
            value={dashboardQuery.data?.kpis.compliance_review_requests ?? 0}
            icon={AlertCircle}
            tone="danger"
          />
          <DashboardStatCard
            label="Today"
            value={dashboardQuery.data?.kpis.today_requests ?? 0}
            icon={Calendar}
            tone="info"
          />
          <DashboardStatCard
            label="This week"
            value={dashboardQuery.data?.kpis.this_week_requests ?? 0}
            icon={Calendar}
            tone="info"
          />
          <DashboardStatCard
            label="This month"
            value={dashboardQuery.data?.kpis.this_month_requests ?? 0}
            icon={Calendar}
            tone="info"
          />
          <DashboardStatCard
            label="Accepted"
            value={dashboardQuery.data?.kpis.accepted_requests ?? 0}
            icon={ArrowUp}
            tone="warning"
          />
          <DashboardStatCard
            label="Cancelled"
            value={dashboardQuery.data?.kpis.rejected_requests ?? 0}
            icon={ArrowDown}
            tone="neutral"
          />
        </div>
      </section>

      {/* ===== Charts ============================================ */}
      <section
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
        aria-label="Charts"
      >
        <Card>
          <CardHeader>
            <CardTitle>Request trend (last 30 days)</CardTitle>
          </CardHeader>
          <CardContent>
            {dashboardQuery.data?.daily_trend &&
            dashboardQuery.data.daily_trend.length ? (
              <AdminLineChart
                data={groupTrendByDay(dashboardQuery.data.daily_trend)}
                xKey="day"
                series={[
                  { key: "prescription", label: "Prescription", dataKey: "prescription" },
                  { key: "medication", label: "Medication", dataKey: "medication" },
                ]}
                height={220}
                aria-label="Daily request trend"
              />
            ) : (
              <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
                <LoadingSpinner size="sm" className="mr-2" /> Loading…
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Performance</CardTitle>
          </CardHeader>
          <CardContent>
            {dashboardQuery.data ? (
              <div className="grid grid-cols-2 gap-3">
                <PerfTile
                  label="Avg time to first response"
                  value={formatSeconds(
                    dashboardQuery.data.performance.avg_seconds_to_first_response,
                  )}
                />
                <PerfTile
                  label="Avg time to fulfilment"
                  value={formatSeconds(
                    dashboardQuery.data.performance.avg_seconds_to_fulfillment,
                  )}
                />
                <PerfTile
                  label="Fulfillment rate"
                  value={formatPct(dashboardQuery.data.performance.fulfillment_rate)}
                />
                <PerfTile
                  label="Rejection rate"
                  value={formatPct(dashboardQuery.data.performance.rejection_rate)}
                />
                <PerfTile
                  label="Compliance review rate"
                  value={formatPct(
                    dashboardQuery.data.performance.compliance_review_rate,
                  )}
                />
              </div>
            ) : (
              <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
                <LoadingSpinner size="sm" className="mr-2" /> Loading…
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* ===== AI analytics + Live feed =========================== */}
      <section
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
        aria-label="AI + Live"
      >
        <Card>
          <CardHeader>
            <CardTitle>AI compliance analytics</CardTitle>
          </CardHeader>
          <CardContent>
            {dashboardQuery.data ? (
              <div className="grid grid-cols-2 gap-3">
                <PerfTile
                  label="Total AI analyses"
                  value={String(
                    dashboardQuery.data.ai_analytics.total_ai_analyses,
                  )}
                />
                <PerfTile
                  label="Compliance reviews triggered"
                  value={String(
                    dashboardQuery.data.ai_analytics.compliance_reviews_triggered,
                  )}
                />
                <PerfTile
                  label="Admin approved after AI"
                  value={String(
                    dashboardQuery.data.ai_analytics.admin_approved_after_ai,
                  )}
                />
                <PerfTile
                  label="Admin rejected after AI"
                  value={String(
                    dashboardQuery.data.ai_analytics.admin_rejected_after_ai,
                  )}
                />
                <PerfTile
                  label="True positive rate"
                  value={formatPct(dashboardQuery.data.ai_analytics.true_positive_rate)}
                />
                <PerfTile
                  label="False positive rate"
                  value={formatPct(
                    dashboardQuery.data.ai_analytics.false_positive_rate,
                  )}
                />
              </div>
            ) : (
              <div className="flex h-[180px] items-center justify-center text-sm text-muted-foreground">
                <LoadingSpinner size="sm" className="mr-2" /> Loading…
              </div>
            )}
          </CardContent>
        </Card>
        <LiveOperationsFeed
          events={mergedEvents}
          hasMore={moreCursor !== null && moreCursor !== undefined}
          isLoading={isLoadingMore}
          isError={eventsQuery.isError || loadMoreError != null}
          liveConnected={liveConnected}
          liveEventCount={liveEvents.length}
          onLoadMore={onLoadMore}
          onRefresh={() => {
            setMoreEvents([]);
            setMoreCursor(undefined);
            void eventsQuery.refetch();
          }}
        />
      </section>

      {/* ===== Leaderboard ======================================== */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Top pharmacies</CardTitle>
            <FilterSelect
              value={leaderboardSortBy}
              onChange={(v) => setLeaderboardSortBy(v)}
              options={LEADERBOARD_SORT_OPTIONS}
              aria-label="Sort leaderboard by"
            />
          </div>
        </CardHeader>
        <CardContent>
          {topPharmaciesQuery.data &&
          topPharmaciesQuery.data.items.length > 0 ? (
            <ol className="divide-y">
              {topPharmaciesQuery.data.items.map((p, i) => (
                <li
                  key={p.pharmacist_id}
                  className="flex items-center gap-3 py-3"
                >
                  <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {p.pharmacy_name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p.total_responses} responses · {p.yes_responses} YES ·{" "}
                      {p.fulfilled_count} fulfilled
                    </p>
                  </div>
                  <div className="flex gap-3 text-right text-xs">
                    <div>
                      <p className="text-muted-foreground">Acceptance</p>
                      <p className="font-semibold tabular-nums">
                        {formatPct(p.acceptance_rate)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Fulfillment</p>
                      <p className="font-semibold tabular-nums">
                        {formatPct(p.fulfillment_rate)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Speed</p>
                      <p className="font-semibold tabular-nums">
                        {formatSeconds(p.avg_response_seconds)}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No data in this window.
            </p>
          )}
        </CardContent>
      </Card>

      {/* ===== Every-request table ================================= */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <CardTitle>Every request</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                {requestsQuery.data
                  ? `${requestsQuery.data.total} total · page ${
                      Math.floor(
                        requestsQuery.data.offset / requestsQuery.data.limit,
                      ) + 1
                    } of ${Math.max(
                      1,
                      Math.ceil(
                        requestsQuery.data.total / requestsQuery.data.limit,
                      ),
                    )}`
                  : "Loading…"}
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPageOffset(0);
                }}
                placeholder="Search patient, phone, description…"
                className="sm:w-64"
              />
              <FilterSelect
                value={requestType}
                onChange={(v) => {
                  setRequestType(v);
                  setPageOffset(0);
                }}
                options={TYPE_OPTIONS}
                aria-label="Filter by request type"
              />
              <FilterSelect
                value={statusFilter}
                onChange={(v) => {
                  setStatusFilter(v);
                  setPageOffset(0);
                }}
                options={STATUS_OPTIONS}
                aria-label="Filter by status"
              />
              <FilterSelect
                value={sort}
                onChange={(v) => setSort(v)}
                options={SORT_OPTIONS}
                aria-label="Sort order"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={requestColumns}
            rows={requestsQuery.data?.items ?? []}
            rowKey={(r) => r.id}
            loading={requestsQuery.isFetching && !requestsQuery.data}
            emptyState={
              <div className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground">
                <Filter className="h-5 w-5 opacity-40" aria-hidden />
                <span>No requests match the current filters.</span>
              </div>
            }
            pagination={
              requestsQuery.data
                ? {
                    offset: requestsQuery.data.offset,
                    pageSize: requestsQuery.data.limit,
                    total: requestsQuery.data.total,
                    onPrev: () =>
                      setPageOffset(
                        Math.max(0, requestsQuery.data.offset - requestsQuery.data.limit),
                      ),
                    onNext: () =>
                      setPageOffset(requestsQuery.data.offset + requestsQuery.data.limit),
                  }
                : undefined
            }
            onRowClick={(r) => {
              window.location.href = `/admin/operations/${r.id}`;
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================================
// small composites
// ============================================================================

function PerfTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
        {value}
      </p>
    </div>
  );
}

function groupTrendByDay(
  trend: {
    day: string;
    count: number;
    request_type: "prescription" | "medication";
  }[],
): Array<Record<string, number | string>> {
  const map = new Map<
    string,
    { day: string; prescription: number; medication: number }
  >();
  for (const t of trend) {
    if (!map.has(t.day)) {
      map.set(t.day, { day: t.day, prescription: 0, medication: 0 });
    }
    const row = map.get(t.day)!;
    if (t.request_type === "prescription") row.prescription += t.count;
    else if (t.request_type === "medication") row.medication += t.count;
  }
  return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day));
}
