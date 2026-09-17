import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck, PackageSearch } from "lucide-react";

import { exchangeApi, type ExchangeCreatePayload } from "@/api/exchange";
import { keys } from "@/api/keys";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { MedicationOption } from "./types";

export interface CreateExchangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ExpirationDraft {
  quantity: number;
  expiration_date: string;
}

/**
 * Create-exchange dialog. Field set, defaults, and the submit payload are
 * identical to the previous inline form — only the presentation changed
 * (dialog shell, labelled groups, loading submit state).
 */
export function CreateExchangeDialog({ open, onOpenChange }: CreateExchangeDialogProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [intent, setIntent] = useState<"GIVE" | "NEED">("GIVE");
  const [medCode, setMedCode] = useState("");
  const [medName, setMedName] = useState("");
  const [qty, setQty] = useState(10);
  const [ppb, setPpb] = useState("");
  const [tp, setTp] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [exps, setExps] = useState<ExpirationDraft[]>([]);
  const [search, setSearch] = useState("");

  const medsQuery = useQuery({
    queryKey: ["meds", search],
    queryFn: () => exchangeApi.searchMeds(search),
    enabled: search.length >= 1,
  });
  const medOptions: MedicationOption[] = Array.isArray(medsQuery.data) ? medsQuery.data : [];

  const create = useMutation({
    mutationFn: (payload: ExchangeCreatePayload) => exchangeApi.create(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.exchange.all, exact: false });
      onOpenChange(false);
    },
  });

  const submitError = create.isError ? String((create.error as { message?: string })?.message ?? "") : "";

  function handleSubmit() {
    const payload: ExchangeCreatePayload = {
      intent,
      quantity: qty,
      valid_until: validUntil ? new Date(validUntil).toISOString() : new Date(Date.now() + 86400000).toISOString(),
      medication_code: medCode || undefined,
      medication_name: medName || undefined,
      price_per_box: ppb ? Number(ppb) : undefined,
      total_price: tp ? Number(tp) : undefined,
      expirations: exps.map((e) => ({
        quantity: e.quantity,
        expiration_date: new Date(e.expiration_date).toISOString(),
      })),
    };
    create.mutate(payload);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("exchange.createTitle")} description={t("exchange.createDescription")}>
        <div className="flex flex-col gap-4">
          <div role="group" aria-label={t("exchange.intentFilterLabel")} className="grid grid-cols-2 gap-2">
            {(
              [
                { value: "GIVE", label: t("exchange.give"), Icon: PackageCheck },
                { value: "NEED", label: t("exchange.need"), Icon: PackageSearch },
              ] as const
            ).map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={intent === value}
                onClick={() => setIntent(value)}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-card border px-4 py-3 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  intent === value
                    ? "border-primary bg-primary-50 text-primary-700"
                    : "border-border bg-card text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="exchange-med-search" className="text-sm font-medium text-foreground">
              {t("exchange.medication")}
            </label>
            <Input
              id="exchange-med-search"
              placeholder={t("exchange.searchMedication")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoComplete="off"
            />
            {medOptions.length > 0 ? (
              <ul className="max-h-40 overflow-auto rounded-input border border-border" role="listbox">
                {medOptions.map((m) => (
                  <li key={m.code} role="option" aria-selected={medCode === m.code}>
                    <button
                      type="button"
                      className="block w-full p-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={() => {
                        setMedCode(m.code);
                        setMedName(m.name);
                        setSearch(m.name);
                      }}
                    >
                      {m.name} ({m.dci})
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t("exchange.selectedMedication")}: {medName || medCode || "—"}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="exchange-qty" className="text-sm font-medium text-foreground">
                {t("exchange.quantity")}
              </label>
              <Input id="exchange-qty" type="number" value={qty} onChange={(e) => setQty(Number(e.target.value))} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="exchange-ppb" className="text-sm font-medium text-foreground">
                {t("exchange.pricePerBox")}
              </label>
              <Input id="exchange-ppb" type="number" value={ppb} onChange={(e) => setPpb(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="exchange-tp" className="text-sm font-medium text-foreground">
                {t("exchange.totalPrice")}
              </label>
              <Input id="exchange-tp" type="number" value={tp} onChange={(e) => setTp(e.target.value)} />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="exchange-valid-until" className="text-sm font-medium text-foreground">
              {t("exchange.validUntil")}
            </label>
            <Input
              id="exchange-valid-until"
              type="datetime-local"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </div>

          <ExpirationEditor exps={exps} onChange={setExps} />

          {submitError ? (
            <p role="alert" className="text-sm text-danger">
              {submitError}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={handleSubmit} loading={create.isPending}>
            {t("exchange.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExpirationEditor({
  exps,
  onChange,
}: {
  exps: ExpirationDraft[];
  onChange: (next: ExpirationDraft[]) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState(10);
  const [d, setD] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <span id="exchange-exps-label" className="text-sm font-medium text-foreground">
        {t("exchange.expirations")}
      </span>
      {exps.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-labelledby="exchange-exps-label">
          {exps.map((e, i) => (
            <li key={i} className="flex items-center justify-between rounded-input bg-muted/60 px-3 py-1.5 text-sm">
              <span>
                {e.quantity} · {e.expiration_date}
              </span>
              <button
                type="button"
                onClick={() => onChange(exps.filter((_, j) => j !== i))}
                aria-label={t("exchange.removeExpiration", { count: i + 1 })}
                className="rounded-button p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          type="number"
          value={q}
          onChange={(e) => setQ(Number(e.target.value))}
          className="w-24"
          aria-label={t("exchange.quantity")}
        />
        <Input type="date" value={d} onChange={(e) => setD(e.target.value)} aria-label={t("exchange.expirations")} />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (d) onChange([...exps, { quantity: q, expiration_date: d }]);
            setD("");
          }}
        >
          {t("exchange.addExpiration")}
        </Button>
      </div>
    </div>
  );
}
