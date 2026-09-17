import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, CheckCircle2, History, Search, XCircle } from "lucide-react";

import { toHttpError } from "@/api/client";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { RequestStatusPill } from "@/components/ui/status-pill";
import { usePharmacistHistory } from "@/hooks/usePharmacistFeed";
import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/cn";
import type { PharmacistHistoryItem } from "@/lib/pharmacist";
import { useI18n } from "@/i18n";

type Tab = "all" | "YES" | "NO";
type Sort = "newest" | "oldest";

/**
 * Pharmacist response history (F4.6) — route /pharmacist/responses.
 *
 * Lists the requests the pharmacist has responded to (GET /responses/history,
 * mapped to a privacy-safe UI model), with Available / Not-available tabs,
 * text search and newest/oldest sort. Each row shows the request id (short),
 * the pharmacist's own response, the response date, and the final outcome
 * (fulfilled / expired / cancelled / awaiting). No patient identity is shown.
 *
 * Note: GET /responses/history returns only the request list, so the YES/NO
 * grouping relies on the pharmacist's own response status captured client-side
 * during this session (see usePharmacistFeed.useRespondToRequest). Rows whose
 * status isn't yet known appear under the "All" tab and render a neutral
 * "Responded" label.
 */
export function PharmacistResponsesPage() {
  const { t } = useI18n();
  const history = usePharmacistHistory();
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");

  const items = history.data ?? [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = items.filter((it) => {
      if (tab !== "all" && it.responseStatus !== tab) return false;
      if (!q) return true;
      return (
        (it.description ?? "").toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q)
      );
    });
    // Sort by the request's created_at (the history endpoint is newest-first
    // server-side, but we re-sort to honour the explicit control).
    const dir = sort === "newest" ? -1 : 1;
    return [...matching].sort(
      (a, b) => dir * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
    );
  }, [items, tab, query, sort]);

  const counts = useMemo(() => {
    const c = { all: items.length, YES: 0, NO: 0 };
    for (const it of items) {
      if (it.responseStatus === "YES") c.YES += 1;
      else if (it.responseStatus === "NO") c.NO += 1;
    }
    return c;
  }, [items]);

  const tabs: { key: Tab; label: string; count: number; icon: typeof History }[] = [
    { key: "all", label: t("pharmacist.responses.tabAll"), count: counts.all, icon: History },
    { key: "YES", label: t("pharmacist.responses.tabAvailable"), count: counts.YES, icon: CheckCircle2 },
    { key: "NO", label: t("pharmacist.responses.tabNotAvailable"), count: counts.NO, icon: XCircle },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("pharmacist.responses.title")}
        description={t("pharmacist.responses.subtitle")}
      />

      {/* Tabs double as KPI tiles — icon + label + live count per group. */}
      <div
        role="tablist"
        aria-label="Response status"
        className="grid w-full grid-cols-3 gap-2"
      >
        {tabs.map((tb) => {
          const selected = tab === tb.key;
          const Icon = tb.icon;
          return (
            <button
              key={tb.key}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => setTab(tb.key)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-card border px-3 py-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary/50 bg-primary/5 shadow-sm"
                  : "border-border bg-card hover:border-primary/30 hover:shadow-sm",
              )}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <Icon
                  className={cn(
                    "h-4 w-4",
                    tb.key === "YES" ? "text-success" : tb.key === "NO" ? "text-danger" : "text-muted-foreground",
                  )}
                  aria-hidden
                />
                {tb.label}
              </span>
              <span className="text-2xl font-bold tabular-nums leading-none text-foreground">
                {tb.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search + sort */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex-1">
          {/* Use the <Input> primitive's startIcon slot — it places the
              icon in a flex sibling outside the <input>'s DOM box, so
              there's no z-order interaction with the placeholder text.
              Hand-rolling `<div className="relative">` + absolutely-
              positioned `<Search>` over a bare <input> rendered the
              icon over the placeholder glyphs and made "Search…" read
              as "S[icon]rch…". <Input> handles width reservation. */}
          <Input
            type="search"
            size="md"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("pharmacist.responses.searchPlaceholder")}
            aria-label={t("pharmacist.responses.searchPlaceholder")}
            startIcon={<Search className="h-5 w-5" />}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="sr-only">{t("pharmacist.responses.sortLabel")}</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="h-12 rounded-md border border-input bg-card px-3 text-sm text-foreground focus:ring-2 focus:ring-ring focus-visible:outline-none"
          >
            <option value="newest">{t("pharmacist.responses.sortNewest")}</option>
            <option value="oldest">{t("pharmacist.responses.sortOldest")}</option>
          </select>
        </label>
      </div>

      {/* Body */}
      <div aria-live="polite">
        {history.isLoading ? (
          <HistorySkeleton />
        ) : history.isError ? (
          <ErrorState
            description={toHttpError(history.error).message || t("errors.generic")}
            action={
              <button
                onClick={() => void history.refetch()}
                className="text-sm font-medium text-primary hover:underline"
              >
                {t("common.retry")}
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={History}
            title={
              items.length === 0
                ? t("pharmacist.responses.emptyTitle")
                : t("pharmacist.responses.noResults")
            }
            description={items.length === 0 ? t("pharmacist.responses.emptyBody") : undefined}
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {filtered.map((item) => (
              <HistoryRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- row */

function HistoryRow({ item }: { item: PharmacistHistoryItem }) {
  const { t } = useI18n();
  const description = item.description?.trim() || "Untitled prescription request";
  const shortId = item.id.slice(0, 8);

  return (
    <li>
      <Card className="group animate-fade-in transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-within:border-primary/40">
        <CardContent className="p-4 sm:p-5">
          <Link
            to={`/pharmacist/request/${item.id}`}
            className="flex flex-col gap-3 focus-visible:outline-none"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                  item.responseStatus === "YES"
                    ? "bg-success/15 text-success"
                    : item.responseStatus === "NO"
                      ? "bg-danger/10 text-danger"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {item.responseStatus === "YES" ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : item.responseStatus === "NO" ? (
                  <XCircle className="h-5 w-5" />
                ) : (
                  <History className="h-5 w-5" />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                  {description}
                </span>
                <span className="font-mono text-xs text-muted-foreground">#{shortId}</span>
              </span>
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground"
              >
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
              <RequestStatusPill status={item.status} />
              <ResponseBadge status={item.responseStatus} />
              <span className="ms-auto text-xs text-muted-foreground">
                {item.responseCreatedAt
                  ? t("pharmacist.responses.respondedAt", { when: formatRelative(item.responseCreatedAt) })
                  : t("pharmacist.responses.statusUnknown")}
              </span>
            </div>
          </Link>
        </CardContent>
      </Card>
    </li>
  );
}

function HistorySkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden data-testid="history-skeleton">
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

function ResponseBadge({ status }: { status: PharmacistHistoryItem["responseStatus"] }) {
  const { t } = useI18n();
  if (status === "YES") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
        <CheckCircle2 className="h-3 w-3" aria-hidden />
        {t("pharmacist.responses.tabAvailable")}
      </span>
    );
  }
  if (status === "NO") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">
        <XCircle className="h-3 w-3" aria-hidden />
        {t("pharmacist.responses.tabNotAvailable")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {t("pharmacist.responses.statusUnknown")}
    </span>
  );
}
