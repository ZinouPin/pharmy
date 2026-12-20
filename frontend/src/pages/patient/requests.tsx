import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { History, Plus, Search } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { RequestCard } from "@/components/patient/request-card";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import {
  useDeleteRequest,
  useMyRequests,
  usePatientHistory,
} from "@/hooks/usePatientRequests";
import { cn } from "@/lib/cn";
import type { MedicationRequestRead } from "@/types/domain";
import { useI18n } from "@/i18n";

type Tab = "active" | "fulfilled" | "expired";
type Sort = "newest" | "oldest";

/** Combined active + terminal requests, tabbed by status (F3.4). */
export function PatientRequestsPage() {
  const { t } = useI18n();
  const activeQuery = useMyRequests();
  const historyQuery = usePatientHistory();
  const deleteReq = useDeleteRequest();
  const [tab, setTab] = useState<Tab>("active");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  // Request currently in the delete-confirm dialog (null = dialog closed).
  const [deleteTarget, setDeleteTarget] = useState<MedicationRequestRead | null>(null);

  // Merge in-flight + history into a single source of truth, then classify. The
  // backend returns all statuses from /me (active + pending_fulfillment) and
  // terminal-only from /history (fulfilled/expired/cancelled), so a request
  // can't appear in both.
  const all = useMemo<MedicationRequestRead[]>(() => {
    const inFlight = (activeQuery.data ?? []).filter(
      (r) => r.status === "active" || r.status === "pending_fulfillment",
    );
    const terminal = historyQuery.data ?? [];
    return [...inFlight, ...terminal];
  }, [activeQuery.data, historyQuery.data]);

  const counts = useMemo(() => {
    const c = { active: 0, fulfilled: 0, expired: 0 };
    for (const r of all) {
      if (r.status === "active" || r.status === "pending_fulfillment") c.active += 1;
      else if (r.status === "fulfilled") c.fulfilled += 1;
      else if (r.status === "expired") c.expired += 1;
    }
    return c;
  }, [all]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = all.filter((r) => {
      const matchesTab =
        tab === "active"
          ? r.status === "active" || r.status === "pending_fulfillment"
          : r.status === tab;
      if (!matchesTab) return false;
      if (!q) return true;
      return (r.description ?? "").toLowerCase().includes(q);
    });
    const dir = sort === "newest" ? -1 : 1;
    return [...matching].sort(
      (a, b) => dir * (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()),
    );
  }, [all, tab, query, sort]);

  const loading = activeQuery.isLoading || historyQuery.isLoading;
  const error = activeQuery.error || historyQuery.error;

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "active", label: t("patient.myRequests.tabActive"), count: counts.active },
    { key: "fulfilled", label: t("patient.myRequests.tabFulfilled"), count: counts.fulfilled },
    { key: "expired", label: t("patient.myRequests.tabExpired"), count: counts.expired },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("patient.myRequests.title")}
        description={t("patient.myRequests.subtitle")}
        actions={
          <Button asChild leftIcon={<Plus className="h-4 w-4" />}>
            <Link to="/patient/request/new">{t("patient.myRequests.newRequest")}</Link>
          </Button>
        }
      />

      {/* Tabs (sticky so long lists keep their context). */}
      <div
        role="tablist"
        aria-label={t("patient.detail.requestStatus")}
        className="sticky top-2 z-sticky flex w-full gap-1 rounded-card border border-border bg-card p-1 shadow-sm"
      >
        {tabs.map((tb) => (
          <button
            key={tb.key}
            role="tab"
            type="button"
            aria-selected={tab === tb.key}
            onClick={() => setTab(tb.key)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === tb.key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {tb.label}
            <span
              className={cn(
                "rounded-full px-1.5 text-xs tabular-nums",
                tab === tb.key ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {tb.count}
            </span>
          </button>
        ))}
      </div>

      {/* Search + sort */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex-1">
          <Input
            type="search"
            startIcon={<Search className="h-5 w-5" />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("patient.myRequests.searchPlaceholder")}
            aria-label={t("patient.myRequests.searchPlaceholder")}
          />
        </div>
        <div className="flex-shrink-0">
          <Select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label={t("patient.myRequests.sortLabel")}
            className="sm:w-auto"
          >
            <option value="newest">{t("patient.myRequests.sortNewest")}</option>
            <option value="oldest">{t("patient.myRequests.sortOldest")}</option>
          </Select>
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <RequestsSkeleton />
      ) : error ? (
        <EmptyState
          icon={History}
          title={t("patient.myRequests.loadingError")}
          description={t("patient.myRequests.loadingErrorHint")}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={History}
          title={
            tab === "active"
              ? t("patient.myRequests.emptyActiveTitle")
              : tab === "fulfilled"
                ? t("patient.myRequests.emptyFulfilledTitle")
                : t("patient.myRequests.emptyExpiredTitle")
          }
          description={
            tab === "active"
              ? t("patient.myRequests.emptyActiveBody")
              : query
                ? t("patient.myRequests.noResults")
                : undefined
          }
          action={
            tab === "active" && !query ? (
              <Button asChild leftIcon={<Plus className="h-4 w-4" />}>
                <Link to="/patient/request/new">{t("patient.myRequests.newRequest")}</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.length > 0 ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t("patient.myRequests.showingCount", { count: filtered.length })}
            </p>
          ) : null}
          {filtered.map((r) => (
            <RequestCard
              key={r.id}
              request={r}
              responseCount={r.response_count}
              onDelete={setDeleteTarget}
              deleting={deleteReq.isPending && deleteReq.variables === r.id}
            />
          ))}
        </div>
      )}

      {/* Delete confirmation (per-row, destructive) */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title={t("patient.myRequests.deleteConfirmTitle")}
        description={t("patient.myRequests.deleteConfirmBody")}
        confirmLabel={t("patient.myRequests.deleteConfirm")}
        tone="danger"
        onConfirm={async () => {
          if (!deleteTarget) return;
          const target = deleteTarget;
          setDeleteTarget(null);
          await deleteReq.mutateAsync(target.id);
        }}
        loading={deleteReq.isPending}
      />
    </div>
  );
}

function RequestsSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden data-testid="requests-skeleton">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-card border border-border bg-card p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/4" />
            </div>
            <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
          </div>
          <div className="mt-3 flex gap-2 border-t border-border/60 pt-3">
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
