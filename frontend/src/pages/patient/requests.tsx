import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { History, Plus, Search } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

  // Merge active + history into a single source of truth, then classify. The
  // backend returns active-only from /me and terminal-only from /history, so a
  // request can't appear in both.
  const all = useMemo<MedicationRequestRead[]>(() => {
    const active = (activeQuery.data ?? []).filter((r) => r.status === "active");
    const terminal = historyQuery.data ?? [];
    return [...active, ...terminal];
  }, [activeQuery.data, historyQuery.data]);

  const counts = useMemo(() => {
    const c = { active: 0, fulfilled: 0, expired: 0 };
    for (const r of all) {
      if (r.status === "active") c.active += 1;
      else if (r.status === "fulfilled") c.fulfilled += 1;
      else if (r.status === "expired") c.expired += 1;
    }
    return c;
  }, [all]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = all.filter((r) => {
      if (r.status !== tab) return false;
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

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Request status"
        className="flex w-full gap-1 rounded-lg border border-border bg-card p-1"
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
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("patient.myRequests.searchPlaceholder")}
            className="pl-9"
            aria-label={t("patient.myRequests.searchPlaceholder")}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="sr-only">Sort</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background focus-visible:outline-none"
          >
            <option value="newest">{t("patient.myRequests.sortNewest")}</option>
            <option value="oldest">{t("patient.myRequests.sortOldest")}</option>
          </select>
        </label>
      </div>

      {/* Body */}
      {loading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
      ) : error ? (
        <EmptyState
          icon={History}
          title="Couldn't load your requests"
          description="Please try again in a moment."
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
          {filtered.map((r) => (
            <RequestCard
              key={r.id}
              request={r}
              onDelete={() => setDeleteTarget(r)}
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
        title="Delete this request?"
        description="This permanently removes the request and all pharmacy responses to it. This cannot be undone."
        confirmLabel="Delete"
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
