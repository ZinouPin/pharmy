import { useCallback, memo, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Search,
  Scroll,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { useAdminAuditLogs } from "@/hooks/useAdmin";
import { useI18n } from "@/i18n";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/cn";
import type { AuditLog } from "@/types/domain";

const PAGE_SIZE = 50;

/** Audit logs page (F5.7) — /admin/audit */
export function AdminAuditPage() {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);

  const { data: logs, isLoading, isError, refetch } = useAdminAuditLogs(PAGE_SIZE, offset);

  const filtered = useMemo(() => {
    let result = logs;
    if (search.trim()) {
      const lower = search.toLowerCase();
      result = result?.filter(
        (l) =>
          l.action.toLowerCase().includes(lower) ||
          l.entity_type.toLowerCase().includes(lower) ||
          l.details?.toLowerCase().includes(lower) ||
          l.actor_user_id?.toLowerCase().includes(lower) ||
          l.actor_name?.toLowerCase().includes(lower),
      );
    }
    if (actorFilter.trim()) {
      result = result?.filter((l) => l.actor_user_id === actorFilter.trim());
    }
    if (actionFilter.trim()) {
      const lower = actionFilter.toLowerCase();
      result = result?.filter((l) => l.action.toLowerCase().includes(lower));
    }
    if (entityFilter.trim()) {
      const lower = entityFilter.toLowerCase();
      result = result?.filter((l) => l.entity_type.toLowerCase().includes(lower));
    }
    return result;
  }, [logs, search, actorFilter, actionFilter, entityFilter]);

  const resetFilters = useCallback(() => {
    setSearch("");
    setActorFilter("");
    setActionFilter("");
    setEntityFilter("");
    setOffset(0);
  }, []);

  const toggleExpanded = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.audit.title")}
        description={t("admin.audit.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-center">
          <Input
            type="search"
            className="flex-1 min-w-[200px]"
            size="sm"
            startIcon={<Search className="h-4 w-4" />}
            placeholder={t("admin.audit.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search audit logs"
          />
          <Input
            type="text"
            size="sm"
            placeholder={t("admin.audit.actorLabel")}
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            aria-label="Filter by actor"
          />
          <Input
            type="text"
            size="sm"
            placeholder={t("admin.audit.actionLabel")}
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            aria-label="Filter by action"
          />
          <Input
            type="text"
            size="sm"
            placeholder={t("admin.audit.entityLabel")}
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            aria-label="Filter by entity"
          />
        </CardContent>
      </Card>

      {/* Logs */}
      {isLoading && !logs ? (
        <AuditSkeleton />
      ) : isError ? (
        <ErrorState
          description="We couldn't load audit logs."
          action={
            <button onClick={() => void refetch()} className="text-sm font-medium text-primary hover:underline">
              Try again
            </button>
          }
        />
      ) : !filtered || filtered.length === 0 ? (
        <EmptyState
          title={search ? t("admin.audit.noResults") : t("admin.audit.emptyTitle")}
          icon={Scroll}
          action={
            search || actorFilter || actionFilter || entityFilter ? (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm" role="table">
                <thead className="sticky top-0 bg-card border-b border-border">
                  <tr>
                    <th className="w-8 px-2" />
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.audit.timestamp")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.audit.actor")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.audit.action")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.audit.target")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.audit.details")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((log) => {
                    const isExpanded = expandedId === log.id;
                    return (
                      <AuditRow
                        key={log.id}
                        log={log}
                        isExpanded={isExpanded}
                        onToggle={toggleExpanded}
                      />
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Pagination */}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              Page {Math.floor(offset / PAGE_SIZE) + 1} · Showing {offset + 1}–{offset + (filtered.length ?? 0)}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                {t("admin.audit.prev")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!logs || logs.length < PAGE_SIZE}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
              >
                {t("admin.audit.next")}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------- row component */

const AuditRow = memo(function AuditRow({
  log,
  isExpanded,
  onToggle,
}: {
  log: AuditLog;
  isExpanded: boolean;
  /** Stable per-row callback: receives the row's id so the parent can pass
   *  a single `useCallback` reference instead of a per-row arrow (which
   *  would defeat the `React.memo` shallow comparator). */
  onToggle: (id: string) => void;
}) {
  const { t } = useI18n();

  let parsedDetails: unknown = null;
  if (log.details) {
    try {
      parsedDetails = JSON.parse(log.details);
    } catch {
      parsedDetails = log.details;
    }
  }

  return (
    <>
      <tr
        className={cn(
          "border-b border-border/60 transition-colors hover:bg-muted/30 cursor-pointer",
          isExpanded && "bg-muted/20",
        )}
        onClick={() => onToggle(log.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle(log.id);
          }
        }}
        tabIndex={0}
        role="button"
        aria-expanded={isExpanded}
        aria-label={`Audit entry: ${log.action} on ${log.entity_type}`}
      >
        <td className="px-2 text-muted-foreground">
          <ChevronRight
            className={cn("h-4 w-4 transition-transform", isExpanded && "rotate-90")}
            aria-hidden
          />
        </td>
        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
          {formatDateTime(log.created_at)}
        </td>
        <td className="px-4 py-3">
          {log.actor_name ? (
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-foreground">
                {log.actor_name}
              </span>
              {log.actor_user_id ? (
                <span className="font-mono text-[11px] text-muted-foreground/70">
                  {log.actor_user_id}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="font-mono text-xs">
              {log.actor_user_id ?? t("admin.audit.notAvailable")}
            </span>
          )}
        </td>
        <td className="px-4 py-3">
          <Badge tone="neutral" variant="soft">{log.action}</Badge>
        </td>
        <td className="px-4 py-3">
          <span className="text-muted-foreground">{log.entity_type}</span>
          {log.entity_id ? (
            <span className="ml-1 font-mono text-xs text-muted-foreground/70">{log.entity_id}</span>
          ) : null}
        </td>
        <td className="px-4 py-3 text-muted-foreground max-w-[200px] truncate">
          {log.details
            ? isExpanded
              ? null
              : typeof parsedDetails === "object" && parsedDetails !== null
                ? "Object…"
                : String(log.details).slice(0, 80)
            : t("admin.audit.notAvailable")}
        </td>
      </tr>
      {/* Expanded detail row */}
      {isExpanded ? (
        <tr className="bg-muted/10">
          <td colSpan={6} className="px-4 py-3">
            <div className="rounded-md border border-border bg-card p-3">
              <p className="mb-1 text-xs font-medium text-muted-foreground">{t("admin.audit.details")}</p>
              {parsedDetails !== null ? (
                <pre className="max-h-48 overflow-auto text-xs font-mono text-foreground whitespace-pre-wrap break-all">
                  {JSON.stringify(parsedDetails, null, 2)}
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">{t("admin.audit.notAvailable")}</p>
              )}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
});

/* --------------------------------------------------- skeleton */

function AuditSkeleton() {
  return (
    <Card>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border">
            <tr>
              <th className="w-8 px-2" />
              {["Time", "Actor", "Action", "Target", "Details"].map((h) => (
                <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 8 }).map((_, i) => (
              <tr key={i} className="border-b border-border/60">
                <td className="px-2" />
                {Array.from({ length: 5 }).map((_, j) => (
                  <td key={j} className="px-4 py-3">
                    <Skeleton className="h-4 w-full max-w-[120px]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
