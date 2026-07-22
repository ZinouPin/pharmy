import { useState } from "react";
import { Search } from "lucide-react";

import { toHttpError } from "@/api/client";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { FeedItem } from "@/components/pharmacist/feed-item";
import { OnboardingCard } from "@/components/feedback/onboarding-card";
import {
  useMyResponseFor,
  usePharmacistFeedPages,
  type FeedFilters,
} from "@/hooks/usePharmacistFeed";
import { cn } from "@/lib/cn";
import type { PharmacistRequestView } from "@/lib/pharmacist";
import type { RequestStatus, RequestType } from "@/types/domain";
import { useI18n } from "@/i18n";

type StatusFilter = RequestStatus | "all";
type TypeFilter = RequestType | "all";

/** Per-type tab strip options. The "all" option is implicit (no filter). */
const TYPE_OPTIONS: { value: TypeFilter; labelKey: string }[] = [
  { value: "all", labelKey: "pharmacist.feed.typeAll" },
  { value: "prescription", labelKey: "requestType.prescription" },
  { value: "medication", labelKey: "requestType.medication" },
];

const STATUS_OPTIONS: { value: StatusFilter; labelKey: string }[] = [
  { value: "all", labelKey: "pharmacist.feed.statusAll" },
  { value: "active", labelKey: "status.active" },
  { value: "fulfilled", labelKey: "status.fulfilled" },
  { value: "expired", labelKey: "status.expired" },
  { value: "cancelled", labelKey: "status.cancelled" },
];

/**
 * Pharmacist request feed (F4.1) — route /pharmacist/feed.
 *
 * Anonymous active-request feed with search, status + date filters and
 * load-more pagination. Displays only the privacy-safe fields; no patient
 * identity is ever shown. Backed by GET /requests/search.
 */
export function PharmacistFeedPage() {
  const { t } = useI18n();

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [type, setType] = useState<TypeFilter>("all");
  const [after, setAfter] = useState("");
  const [before, setBefore] = useState("");
  const [maxPage, setMaxPage] = useState(0);
  const [applied, setApplied] = useState<FeedFilters>({});

  const feed = usePharmacistFeedPages(applied, maxPage);

  const applyFilters = () => {
    setMaxPage(0);
    setApplied({
      search: search.trim() || undefined,
      status: status === "all" ? undefined : status,
      requestType: type === "all" ? undefined : type,
      createdAfter: after || undefined,
      createdBefore: before || undefined,
    });
  };

  const clearFilters = () => {
    setSearch("");
    setStatus("all");
    setType("all");
    setAfter("");
    setBefore("");
    setApplied({});
    setMaxPage(0);
  };

  const hasFilters = Boolean(
    applied.search ||
      applied.status ||
      applied.requestType ||
      applied.createdAfter ||
      applied.createdBefore,
  );

  return (
    <div className="flex flex-col gap-6">
      <OnboardingCard
        id="pharmacist-approved-v1"
        title={t("onboarding.pharmacistApproved.title")}
        body={t("onboarding.pharmacistApproved.body")}
      />

      <PageHeader title={t("pharmacist.feed.title")} description={t("pharmacist.feed.subtitle")} />

      {/* Request type tab strip (prescription vs medication). Mirrors the
          patient-side create form's two-tab layout. State is local — no
          URL persistence — so a refresh resets to "all" (the same as
          every other filter on this page). */}
      <div
        role="radiogroup"
        aria-label={t("pharmacist.feed.typeFilterLabel")}
        className="inline-flex w-fit rounded-md border border-border bg-card p-1"
      >
        {TYPE_OPTIONS.map((o) => {
          const selected = type === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                setType(o.value);
                setMaxPage(0);
                setApplied((prev) => ({
                  ...prev,
                  requestType: o.value === "all" ? undefined : o.value,
                }));
              }}
              className={cn(
                "rounded px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(o.labelKey)}
            </button>
          );
        })}
      </div>

      {/* Search + filters */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        {/* w-full on the wrapper so the Input's flex container spans the
            full available width — without it the wrapper shrinks to its
            content (icon + input) and the search bar would be narrow. */}
        <Input
          type="search"
          size="md"
          className="w-full"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") applyFilters();
          }}
          placeholder={t("pharmacist.feed.searchPlaceholder")}
          aria-label={t("pharmacist.feed.searchPlaceholder")}
          startIcon={<Search className="h-5 w-5" />}
        />

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{t("pharmacist.feed.statusFilterLabel")}</span>
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusFilter)}
              aria-label={t("pharmacist.feed.statusFilterLabel")}
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.labelKey)}
                </option>
              ))}
            </Select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{t("pharmacist.feed.afterLabel")}</span>
            <Input
              type="date"
              value={after}
              onChange={(e) => setAfter(e.target.value)}
              aria-label={t("pharmacist.feed.afterLabel")}
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{t("pharmacist.feed.beforeLabel")}</span>
            <Input
              type="date"
              value={before}
              onChange={(e) => setBefore(e.target.value)}
              aria-label={t("pharmacist.feed.beforeLabel")}
            />
          </label>
        </div>

        <div className="flex gap-2">
          <Button size="lg" onClick={applyFilters}>
            {t("pharmacist.feed.applyFilters")}
          </Button>
          {hasFilters ? (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              {t("pharmacist.feed.clearFilters")}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Results — aria-live announces list changes to assistive tech. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {feed.isLoading ? (
          <FeedSkeleton />
        ) : feed.isError ? (
          <ErrorState
            description={toHttpError(feed.error).message || t("errors.generic")}
            action={
              <button
                onClick={() => feed.refetch()}
                className="text-sm font-medium text-primary hover:underline"
              >
                {t("common.retry")}
              </button>
            }
          />
        ) : feed.items.length === 0 ? (
          <EmptyState
            icon={Search}
            title={hasFilters ? t("pharmacist.feed.noResults") : t("pharmacist.feed.emptyTitle")}
            description={hasFilters ? undefined : t("pharmacist.feed.emptyBody")}
          />
        ) : (
          <>
            {feed.items.map((item) => (
              <FeedItemWithResponse key={item.id} request={item} />
            ))}
            {feed.hasMore ? (
              <div className="flex justify-center pt-2">
                <Button
                  variant="outline"
                  onClick={() => setMaxPage((p) => p + 1)}
                  loading={feed.isFetching}
                >
                  {t("pharmacist.feed.loadMore")}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- helpers */

/** FeedItem wrapper that overlays the pharmacist's known own-response. */
function FeedItemWithResponse({ request }: { request: PharmacistRequestView }) {
  const mine = useMyResponseFor(request.id);
  return <FeedItem request={request} myResponse={mine.data?.response_status ?? null} />;
}

function FeedSkeleton() {
  return (
    <div className={cn("flex flex-col gap-3")}>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-3 h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}
