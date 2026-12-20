import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageCheck, PackageSearch, Plus, Trash2 } from "lucide-react";

import { exchangeApi, type ExchangeCreatePayload, type ExchangeLinePayload } from "@/api/exchange";
import { keys } from "@/api/keys";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { lineTotal, round2, type LineDraft } from "./exchangeLines";
import type { MedicationOption } from "./types";

export interface CreateExchangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

let nextKey = 1;

function emptyLine(): LineDraft {
  return {
    key: nextKey++,
    medCode: "",
    medName: "",
    search: "",
    qty: "10",
    ppb: "",
    tp: "",
    lot: "",
    exp: "",
  };
}

/**
 * Create-exchange dialog: one request carrying several medication lines,
 * each with its own product, prices, lot and expiration date. The header
 * carries summary values (first product, summed quantity, grand total)
 * so legacy single-medication views keep working; `lines` carries detail.
 */
export function CreateExchangeDialog({ open, onOpenChange }: CreateExchangeDialogProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [intent, setIntent] = useState<"GIVE" | "NEED">("GIVE");
  const [lines, setLines] = useState<LineDraft[]>(() => [emptyLine()]);
  const [notes, setNotes] = useState("");
  const [validUntil, setValidUntil] = useState("");

  const create = useMutation({
    mutationFn: (payload: ExchangeCreatePayload) => exchangeApi.create(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.exchange.all, exact: false });
      onOpenChange(false);
    },
  });

  const submitError = create.isError ? String((create.error as { message?: string })?.message ?? "") : "";
  const [formError, setFormError] = useState<string | null>(null);

  function patchLine(key: number, patch: Partial<LineDraft>) {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        // Auto-fill this line's total from quantity × price whenever
        // either changes and a price is present.
        if (("qty" in patch || "ppb" in patch) && next.ppb.trim() !== "") {
          const q = Number(next.qty);
          const p = Number(next.ppb);
          if (Number.isFinite(q) && Number.isFinite(p)) {
            next.tp = String(round2(q * p));
          }
        }
        return next;
      }),
    );
    setFormError(null);
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  }

  const grandTotal = round2(lines.reduce((sum, l) => sum + lineTotal(l), 0));
  const headerQty = lines.reduce((sum, l) => sum + (Number.isFinite(Number(l.qty)) ? Number(l.qty) : 0), 0);

  function handleSubmit() {
    for (const l of lines) {
      const hasMed = l.medName.trim() !== "" || l.medCode.trim() !== "";
      const q = Number(l.qty);
      if (!hasMed || !Number.isFinite(q) || q <= 0) {
        setFormError(t("exchange.linesInvalid"));
        return;
      }
    }
    const first = lines[0];
    const payload: ExchangeCreatePayload = {
      intent,
      medication_code: first.medCode.trim() || undefined,
      medication_name: first.medName.trim() || undefined,
      quantity: headerQty > 0 ? headerQty : 1,
      total_price: grandTotal > 0 ? grandTotal : undefined,
      lot_number: first.lot.trim() || undefined,
      valid_until: validUntil ? new Date(validUntil).toISOString() : new Date(Date.now() + 86400000).toISOString(),
      description: notes.trim() || undefined,
      lines: lines.map(
        (l): ExchangeLinePayload => ({
          medication_code: l.medCode.trim() || undefined,
          medication_name: l.medName.trim() || undefined,
          quantity: Number(l.qty),
          price_per_box: l.ppb.trim() !== "" ? Number(l.ppb) : undefined,
          total_price: lineTotal(l) > 0 ? lineTotal(l) : undefined,
          lot_number: l.lot.trim() || undefined,
          expiration_date: l.exp ? new Date(l.exp).toISOString() : undefined,
        }),
      ),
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

          {lines.map((line, i) => (
            <ExchangeLineEditor
              key={line.key}
              index={i}
              line={line}
              canRemove={lines.length > 1}
              onPatch={(patch) => patchLine(line.key, patch)}
              onRemove={() => removeLine(line.key)}
            />
          ))}

          <Button type="button" variant="outline" onClick={() => setLines((prev) => [...prev, emptyLine()])} leftIcon={<Plus className="h-4 w-4" aria-hidden />}>
            {t("exchange.addMedication")}
          </Button>

          {lines.length > 1 || grandTotal > 0 ? (
            <div className="flex items-center justify-between rounded-input bg-muted/60 px-3 py-2 text-sm">
              <span className="font-medium text-muted-foreground">{t("exchange.grandTotal")}</span>
              <span className="font-semibold text-foreground">{grandTotal.toLocaleString()} DZD</span>
            </div>
          ) : null}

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

          <div className="flex flex-col gap-1.5">
            <label htmlFor="exchange-notes" className="text-sm font-medium text-foreground">
              {t("exchange.notes")}
            </label>
            <Textarea
              id="exchange-notes"
              rows={2}
              maxLength={2000}
              placeholder={t("exchange.notesPlaceholder")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {formError || submitError ? (
            <p role="alert" className="text-sm text-danger">
              {formError ?? submitError}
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

function ExchangeLineEditor({
  index,
  line,
  canRemove,
  onPatch,
  onRemove,
}: {
  index: number;
  line: LineDraft;
  canRemove: boolean;
  onPatch: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const medsQuery = useQuery({
    queryKey: ["meds", line.search],
    queryFn: () => exchangeApi.searchMeds(line.search),
    enabled: line.search.length >= 1,
  });
  const medOptions: MedicationOption[] = Array.isArray(medsQuery.data) ? medsQuery.data : [];

  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
      <legend className="px-1 text-xs font-medium text-muted-foreground">
        {t("exchange.medication")} {index + 1}
      </legend>
      <div className="flex flex-col gap-1.5">
        <Input
          placeholder={t("exchange.searchMedication")}
          value={line.search}
          onChange={(e) => onPatch({ search: e.target.value })}
          autoComplete="off"
          aria-label={`${t("exchange.searchMedication")} ${index + 1}`}
        />
        {medOptions.length > 0 ? (
          <ul className="max-h-40 overflow-auto rounded-input border border-border" role="listbox">
            {medOptions.map((m) => (
              <li key={m.code} role="option" aria-selected={line.medCode === m.code}>
                <button
                  type="button"
                  className="block w-full p-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => onPatch({ medCode: m.code, medName: m.name, search: m.name })}
                >
                  {m.name} ({m.dci})
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {t("exchange.selectedMedication")}: {line.medName || line.medCode || "—"}
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`exchange-qty-${line.key}`} className="text-xs font-medium text-foreground">
            {t("exchange.quantity")}
          </label>
          <Input id={`exchange-qty-${line.key}`} type="number" value={line.qty} onChange={(e) => onPatch({ qty: e.target.value })} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`exchange-ppb-${line.key}`} className="text-xs font-medium text-foreground">
            {t("exchange.pricePerBox")}
          </label>
          <Input id={`exchange-ppb-${line.key}`} type="number" value={line.ppb} onChange={(e) => onPatch({ ppb: e.target.value })} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`exchange-tp-${line.key}`} className="text-xs font-medium text-foreground">
            {t("exchange.totalPrice")}
          </label>
          <Input id={`exchange-tp-${line.key}`} type="number" value={line.tp} onChange={(e) => onPatch({ tp: e.target.value })} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`exchange-lot-${line.key}`} className="text-xs font-medium text-foreground">
            {t("exchange.lot")}
          </label>
          <Input
            id={`exchange-lot-${line.key}`}
            value={line.lot}
            maxLength={64}
            placeholder={t("exchange.lotPlaceholder")}
            onChange={(e) => onPatch({ lot: e.target.value })}
            autoComplete="off"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`exchange-exp-${line.key}`} className="text-xs font-medium text-foreground">
            {t("exchange.expirationDate")}
          </label>
          <Input id={`exchange-exp-${line.key}`} type="date" value={line.exp} onChange={(e) => onPatch({ exp: e.target.value })} />
        </div>
      </div>

      {canRemove ? (
        <Button type="button" size="sm" variant="ghost" onClick={onRemove} className="self-end" leftIcon={<Trash2 className="h-4 w-4" aria-hidden />}>
          {t("exchange.removeLine")}
        </Button>
      ) : null}
    </fieldset>
  );
}
