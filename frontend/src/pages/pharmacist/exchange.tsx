import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, PackageSearch, Plus, Store } from "lucide-react";

import { exchangeApi } from "@/api/exchange";
import { keys } from "@/api/keys";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreateExchangeDialog } from "@/features/exchange/CreateExchangeDialog";
import { ExchangeOfferCard } from "@/features/exchange/ExchangeOfferCard";
import { ExchangeToolbar, type ExchangeIntentFilter } from "@/features/exchange/ExchangeToolbar";
import type { ExchangeListItem, ExchangeListResponse } from "@/features/exchange/types";
import { useI18n } from "@/i18n";
import { toHttpError } from "@/api";

type ExchangeTab = "marketplace" | "my" | "history";

const PAGE_SIZE = 20;

function toItems(data: ExchangeListResponse | undefined): ExchangeListItem[] {
  return Array.isArray(data?.items) ? data.items : [];
}

/**
 * Pharmacist exchange marketplace (redesigned presentation only).
 * Queries, mutations, payloads, and routes are unchanged from the previous
 * implementation — this page is a visual reorganisation around the same
 * `exchangeApi` calls.
 */
export function PharmacistExchangePage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ExchangeTab>("marketplace");
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [intent, setIntent] = useState<ExchangeIntentFilter>("ALL");

  const marketplaceParams: Record<string, string | number> = { limit: PAGE_SIZE, offset: 0 };
  if (search.trim() !== "") marketplaceParams.search = search.trim();
  if (intent !== "ALL") marketplaceParams.intent = intent;

  const marketplace = useQuery({
    queryKey: keys.exchange.marketplace(marketplaceParams),
    queryFn: () => exchangeApi.marketplace(marketplaceParams),
  });
  const mine = useQuery({
    queryKey: keys.exchange.my({ limit: PAGE_SIZE, offset: 0 }),
    queryFn: () => exchangeApi.my({ limit: PAGE_SIZE, offset: 0 }),
  });
  const history = useQuery({
    queryKey: ["exchange", "history"],
    queryFn: () => exchangeApi.history({ limit: PAGE_SIZE, offset: 0 }),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => exchangeApi.cancel(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.exchange.all, exact: false });
    },
  });

  const hasMarketplaceFilter = search.trim() !== "" || intent !== "ALL";
  const marketplaceItems = toItems(marketplace.data as ExchangeListResponse | undefined);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("exchange.title")}
        description={t("exchange.subtitle")}
        actions={
          <Button onClick={() => setCreateOpen(true)} leftIcon={<Plus className="h-4 w-4" aria-hidden />}>
            {t("exchange.create")}
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as ExchangeTab)}>
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="marketplace">{t("exchange.marketplace")}</TabsTrigger>
          <TabsTrigger value="my">{t("exchange.myExchanges")}</TabsTrigger>
          <TabsTrigger value="history">{t("exchange.history")}</TabsTrigger>
        </TabsList>

        <TabsContent value="marketplace" className="flex flex-col gap-4">
          <ExchangeToolbar
            search={search}
            onSearchChange={setSearch}
            intent={intent}
            onIntentChange={setIntent}
          />
          {!marketplace.isLoading && !marketplace.isError && marketplaceItems.length > 0 ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t("exchange.showingCount", { count: marketplaceItems.length })}
            </p>
          ) : null}
          <div aria-live="polite" className="flex flex-col gap-3">
            <ExchangeListState
              isLoading={marketplace.isLoading}
              isError={marketplace.isError}
              errorMessage={marketplace.isError ? toHttpError(marketplace.error).message : ""}
              onRetry={() => void marketplace.refetch()}
              items={marketplaceItems}
              empty={
                <EmptyState
                  icon={PackageSearch}
                  title={t("exchange.emptyMarketplaceTitle")}
                  description={
                    hasMarketplaceFilter
                      ? t("exchange.emptyMarketplaceDescription")
                      : t("exchange.emptyMarketplaceEmptyDescription")
                  }
                  action={
                    hasMarketplaceFilter ? undefined : (
                      <Button
                        variant="outline"
                        onClick={() => setCreateOpen(true)}
                        leftIcon={<Plus className="h-4 w-4" aria-hidden />}
                      >
                        {t("exchange.create")}
                      </Button>
                    )
                  }
                />
              }
            />
          </div>
        </TabsContent>

        <TabsContent value="my" className="flex flex-col gap-4">
          <div aria-live="polite" className="flex flex-col gap-3">
            <ExchangeListState
              isLoading={mine.isLoading}
              isError={mine.isError}
              errorMessage={mine.isError ? toHttpError(mine.error).message : ""}
              onRetry={() => void mine.refetch()}
              items={toItems(mine.data as ExchangeListResponse | undefined)}
              showCancel
              cancelPending={cancel.isPending}
              onCancel={(id) => cancel.mutate(id)}
              empty={
                <EmptyState
                  icon={Store}
                  title={t("exchange.emptyMineTitle")}
                  description={t("exchange.emptyMineDescription")}
                  action={
                    <Button
                      variant="outline"
                      onClick={() => setCreateOpen(true)}
                      leftIcon={<Plus className="h-4 w-4" aria-hidden />}
                    >
                      {t("exchange.create")}
                    </Button>
                  }
                />
              }
            />
          </div>
        </TabsContent>

        <TabsContent value="history" className="flex flex-col gap-4">
          <div aria-live="polite" className="flex flex-col gap-3">
            <ExchangeListState
              isLoading={history.isLoading}
              isError={history.isError}
              errorMessage={history.isError ? toHttpError(history.error).message : ""}
              onRetry={() => void history.refetch()}
              items={toItems(history.data as ExchangeListResponse | undefined)}
              empty={
                <EmptyState
                  icon={History}
                  title={t("exchange.emptyHistoryTitle")}
                  description={t("exchange.emptyHistoryDescription")}
                />
              }
            />
          </div>
        </TabsContent>
      </Tabs>

      <CreateExchangeDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

interface ExchangeListStateProps {
  isLoading: boolean;
  isError: boolean;
  errorMessage: string;
  onRetry: () => void;
  items: ExchangeListItem[];
  empty: ReactNode;
  showCancel?: boolean;
  cancelPending?: boolean;
  onCancel?: (id: string) => void;
}

function ExchangeListState({
  isLoading,
  isError,
  errorMessage,
  onRetry,
  items,
  empty,
  showCancel,
  cancelPending,
  onCancel,
}: ExchangeListStateProps) {
  const { t } = useI18n();
  if (isLoading) {
    return (
      <div className="flex flex-col gap-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-card border border-border bg-card p-4 sm:p-5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-2 h-7 w-64" />
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
              <Skeleton className="h-9" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <ErrorState
        title={t("errors.genericTitle")}
        description={errorMessage || t("errors.generic")}
        action={
          <button
            type="button"
            onClick={onRetry}
            className="text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("common.retry")}
          </button>
        }
      />
    );
  }
  if (items.length === 0) return <>{empty}</>;
  return (
    <>
      {items.map((ex) => (
        <ExchangeOfferCard
          key={ex.id}
          exchange={ex}
          showCancel={showCancel}
          cancelPending={cancelPending}
          onCancel={onCancel}
        />
      ))}
    </>
  );
}
