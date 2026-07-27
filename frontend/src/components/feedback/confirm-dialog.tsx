import { type ReactNode, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Variant of the confirm button. Use "danger" for destructive actions. */
  tone?: "primary" | "danger" | "success";
  onConfirm: () => void | Promise<void>;
  loading?: boolean;
  /** When set, renders an input field that must match this string exactly
   *  before the confirm button enables (typed-string gate for destructive
   *  actions). */
  gatePhrase?: string;
}

/** Confirmation modal for irreversible/destructive actions. Focus moves to the
 *  confirm button on open; ESC + overlay click cancel. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel: confirmLabelProp,
  cancelLabel: cancelLabelProp,
  tone = "primary",
  onConfirm,
  loading,
  gatePhrase,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const confirmLabel = confirmLabelProp ?? t("common.confirm");
  const cancelLabel = cancelLabelProp ?? t("common.cancel");
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (!open) return;
    if (!open) setTyped("");
  }, [open]);

  const gateOk = !gatePhrase || typed === gatePhrase;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={typeof description === "string" ? description : undefined}
      >
        {typeof description !== "string" ? description : null}
        {gatePhrase ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm text-muted-foreground">
              {t("admin.system.purgeAllGate", { phrase: gatePhrase })}
            </label>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={gatePhrase}
              className="font-mono"
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={tone} loading={loading} disabled={!gateOk} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
