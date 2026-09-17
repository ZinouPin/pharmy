import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CalendarClock, Hash, MapPin, PackageCheck, PackageSearch } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { ExchangeListItem } from "./types";

export interface ExchangeOfferCardProps {
  exchange: ExchangeListItem;
  /** Show the Cancel action (My Exchanges, active rows only). */
  showCancel?: boolean;
  onCancel?: (id: string) => void;
  cancelPending?: boolean;
}

function formatDzd(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toLocaleString()} DZD`;
}

function formatDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString();
}

function formatDateTime(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : `${d.toLocaleDateString()} · ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * One exchange offer, rewritten for scanability. Same data as before —
 * intent (icon + label, never color-only), medication, quantity, prices,
 * collapsible expiration batches, validity, pharmacy, View link.
 */
export function ExchangeOfferCard({ exchange: ex, showCancel, onCancel, cancelPending }: ExchangeOfferCardProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const isGive = ex.intent === "GIVE";
  const IntentIcon = isGive ? PackageCheck : PackageSearch;
  const expirations = ex.expirations ?? [];
  const visibleExpirations = expanded ? expirations : expirations.slice(0, 2);
  const lines = ex.lines ?? [];
  const visibleLines = expanded ? lines : lines.slice(0, 2);
  const pharmacyLine = [ex.pharmacy_name, ex.wilaya_display ?? ex.pharmacy_address]
    .filter(Boolean)
    .join(" · ");

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={isGive ? "success" : "info"}>
            <IntentIcon className="h-3.5 w-3.5" aria-hidden />
            {isGive ? t("exchange.giveShort") : t("exchange.needShort")}
          </Badge>
          <Badge tone="neutral" variant="outline">
            {ex.status}
          </Badge>
          {typeof ex.offers_count === "number" && ex.offers_count > 0 ? (
            <span className="ms-auto text-xs text-muted-foreground">
              {t("exchange.offersCount", { count: ex.offers_count })}
            </span>
          ) : null}
        </div>

        {lines.length > 0 ? (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("exchange.medication")} · {lines.length}
            </p>
            <ul className="mt-1 flex flex-col gap-1.5">
              {visibleLines.map((l) => (
                <li key={l.id} className="text-sm">
                  <span className="font-semibold text-foreground">{l.medication_name}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {l.quantity.toLocaleString()} {t("exchange.boxes")}
                    {typeof l.total_price === "number" ? ` · ${formatDzd(l.total_price)}` : null}
                  </span>
                  {l.lot_number || l.expiration_date ? (
                    <span className="block text-xs text-muted-foreground">
                      {l.lot_number ? `${t("exchange.lot")}: ${l.lot_number}` : null}
                      {l.lot_number && l.expiration_date ? " · " : null}
                      {l.expiration_date ? formatDate(l.expiration_date) : null}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {lines.length > 2 ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="mt-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {expanded
                  ? t("exchange.showLess")
                  : t("exchange.moreMedications", { count: lines.length - 2 })}
              </button>
            ) : null}
          </div>
        ) : (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("exchange.medication")}
            </p>
            <p className="text-lg font-semibold leading-snug text-foreground">{ex.medication_name}</p>
            {ex.medication_dci ? (
              <p className="text-sm text-muted-foreground">{ex.medication_dci}</p>
            ) : null}
            {ex.lot_number ? (
              <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                <Hash className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {t("exchange.lot")}: {ex.lot_number}
              </p>
            ) : null}
          </div>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">{t("exchange.quantityLabel")}</dt>
            <dd className="font-medium text-foreground">
              {ex.quantity.toLocaleString()} {t("exchange.boxes")}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t("exchange.pricePerBoxLabel")}</dt>
            <dd className="font-medium text-foreground">{formatDzd(ex.price_per_box)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t("exchange.totalLabel")}</dt>
            <dd className="font-medium text-foreground">{formatDzd(ex.total_price)}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarClock className="h-3 w-3" aria-hidden />
              {t("exchange.validUntilLabel")}
            </dt>
            <dd className="font-medium text-foreground">{formatDateTime(ex.valid_until)}</dd>
          </div>
        </dl>

        {expirations.length > 0 ? (
          <div className="rounded-input bg-muted/60 px-3 py-2 text-sm">
            <p className="text-xs font-medium text-muted-foreground">{t("exchange.expirations")}</p>
            <ul className="mt-1 flex flex-col gap-0.5 text-foreground">
              {visibleExpirations.map((e, i) => (
                <li key={i}>
                  {e.quantity.toLocaleString()} {t("exchange.boxes")} · {formatDate(e.expiration_date)}
                </li>
              ))}
            </ul>
            {expirations.length > 2 ? (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="mt-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {expanded
                  ? t("exchange.showLess")
                  : t("exchange.showMore", { count: expirations.length - 2 })}
              </button>
            ) : null}
          </div>
        ) : null}

        {pharmacyLine ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{pharmacyLine}</span>
          </p>
        ) : null}

        <div className={cn("flex items-center gap-2 pt-1", showCancel && ex.status === "active" ? "justify-between" : "justify-end")}>
          {showCancel && ex.status === "active" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onCancel?.(ex.id)}
              loading={cancelPending}
            >
              {t("exchange.cancel")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" asChild>
            <Link to={`/pharmacist/exchange/${ex.id}`}>
              {t("exchange.view")}
              <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
