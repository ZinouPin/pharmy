import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";

export type ExchangeIntentFilter = "ALL" | "GIVE" | "NEED";

export interface ExchangeToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  intent: ExchangeIntentFilter;
  onIntentChange: (value: ExchangeIntentFilter) => void;
}

const INTENTS: ExchangeIntentFilter[] = ["ALL", "GIVE", "NEED"];

/**
 * Compact marketplace toolbar: debounced text search (backend `search`
 * param) + intent segmented control (backend `intent` param). No other
 * filters — the backend supports nothing else on this endpoint.
 */
export function ExchangeToolbar({ search, onSearchChange, intent, onIntentChange }: ExchangeToolbarProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(search);

  // Keep the draft in sync when the parent resets the search externally.
  useEffect(() => {
    setDraft(search);
  }, [search]);

  // Debounce keystrokes so we don't refetch on every character.
  useEffect(() => {
    if (draft === search) return;
    const id = setTimeout(() => onSearchChange(draft), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const hasActiveFilter = search !== "" || intent !== "ALL";

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="relative flex-1">
        <Input
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t("exchange.searchMedication")}
          aria-label={t("exchange.searchMedication")}
          startIcon={<Search className="h-4 w-4" aria-hidden />}
        />
        {draft !== "" ? (
          <button
            type="button"
            onClick={() => {
              setDraft("");
              onSearchChange("");
            }}
            aria-label={t("exchange.clearSearch")}
            className="absolute end-2 top-1/2 -translate-y-1/2 rounded-button p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>

      <div
        role="group"
        aria-label={t("exchange.intentFilterLabel")}
        className="inline-flex items-center gap-1 self-start rounded-input bg-muted p-1 sm:self-auto"
      >
        {INTENTS.map((value) => {
          const active = intent === value;
          const label =
            value === "ALL"
              ? t("exchange.intentAll")
              : value === "GIVE"
                ? t("exchange.giveShort")
                : t("exchange.needShort");
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              onClick={() => onIntentChange(value)}
              className={cn(
                "rounded-button px-3 py-1.5 text-sm font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          );
        })}
      </div>

      {hasActiveFilter ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft("");
            onSearchChange("");
            onIntentChange("ALL");
          }}
          className="self-start sm:self-auto"
        >
          {t("exchange.clearFilters")}
        </Button>
      ) : null}
    </div>
  );
}
