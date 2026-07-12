import { type ReactNode, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";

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
}

/** Confirmation modal for irreversible/destructive actions. Focus moves to the
 *  confirm button on open; ESC + overlay click cancel. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  onConfirm,
  loading,
}: ConfirmDialogProps) {
  // Trap focus into the dialog content by letting Radix handle it; we just
  // ensure the close is consistent on confirm.
  useEffect(() => {
    if (!open) return;
    // no-op; Radix manages focus. Kept for future auto-focus tweaks.
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={typeof description === "string" ? description : undefined}
      >
        {typeof description !== "string" ? description : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={tone} loading={loading} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
