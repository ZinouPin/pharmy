import { Loader2, Trash2 } from "lucide-react";

import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { useRequestDeleteImpact } from "@/hooks/useAdminOperations";
import { formatDateTime } from "@/lib/time";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";

interface RequestDeleteDialogProps {
  requestId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  loading?: boolean;
}

export function RequestDeleteDialog({
  requestId,
  open,
  onOpenChange,
  onConfirm,
  loading,
}: RequestDeleteDialogProps) {
  const { t } = useI18n();
  const { data: impact, isLoading } = useRequestDeleteImpact(
    open ? requestId : undefined,
  );

  const description = (
    <div className="flex flex-col gap-3 text-sm">
      <p>{t("admin.operations.deleteConfirmBody")}</p>
      {isLoading ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Calculating impact…
        </div>
      ) : impact ? (
        <div className="rounded-md border border-border bg-muted/30 p-3">
          <ul className="list-inside list-disc space-y-1 text-sm">
            <li>
              <strong>{impact.response_count}</strong> pharmacy response
              {impact.response_count !== 1 ? "s" : ""}
            </li>
            {impact.file_to_delete ? (
              <li>1 attached image file</li>
            ) : null}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Badge tone="neutral">{impact.status.replace(/_/g, " ")}</Badge>
            <span>
              Expires {impact.expires_at ? formatDateTime(impact.expires_at) : "—"}
            </span>
          </div>
        </div>
      ) : null}
      <p className="mt-1 text-xs text-warning">
        {t("admin.operations.deleteIrreversibleWarning")}
      </p>
    </div>
  );

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("admin.operations.deleteConfirmTitle")}
      description={description}
      confirmLabel={t("admin.operations.deleteConfirm") ?? "Delete"}
      cancelLabel={t("admin.operations.cancel") ?? "Cancel"}
      tone="danger"
      loading={loading}
      onConfirm={onConfirm}
    />
  );
}
