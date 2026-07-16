/**
 * Inline redaction status, shown in place of the picker while the OCR pass
 * runs or the redact-to-blob step finalizes.
 *
 * The hybrid state machine renders the <RedactionEditor> during the `editing`
 * phase directly in the parent; this component handles the busy/done states
 * and the retake control.
 *
 * The parent owns the file lifecycle; this component only renders status.
 */
import { AlertTriangle, Loader2, RefreshCw, ShieldCheck } from "lucide-react";

import { cn } from "@/lib/cn";
import { ProgressBar } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import type { RedactionStatus } from "@/hooks/useRedactPrescription";

export interface RedactionPreviewProps {
  status: RedactionStatus;
  progress: number;
  onRetake: () => void;
}

export function RedactionPreview({
  status,
  progress,
  onRetake,
}: RedactionPreviewProps) {
  const { t } = useI18n();
  const busy = status === "ocr-running" || status === "redacting";

  if (busy) {
    const pct = Math.round(progress * 100);
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4" aria-live="polite">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
          {status === "redacting"
            ? t("patient.newRequest.redaction.redacting")
            : t("patient.newRequest.redaction.analyzing")}
        </div>
        <ProgressBar value={pct} label={t("patient.newRequest.redaction.progress", { percent: pct })} />
        <p className="text-xs text-muted-foreground">
          {t("patient.newRequest.redaction.progress", { percent: pct })}
        </p>
      </div>
    );
  }

  if (status === "done") {
    return (
      <div className="flex flex-col gap-3">
        <div
          className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/5 p-4"
          role="status"
        >
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold text-foreground">
              {t("patient.newRequest.redaction.success")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("patient.newRequest.redaction.successHint")}
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetake} leftIcon={<RefreshCw className="h-4 w-4" />}>
          {t("patient.newRequest.redaction.retake")}
        </Button>
      </div>
    );
  }

  if (status === "error") {
    const title = t("patient.newRequest.redaction.ocrFailedTitle");
    const body = t("patient.newRequest.redaction.ocrFailedBody");
    return (
      <div
        className={cn(
          "flex flex-col gap-3 rounded-lg border border-danger/30 bg-danger/5 p-4",
        )}
        role="alert"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold text-danger">{title}</p>
            <p className="text-xs text-muted-foreground">{body}</p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetake} leftIcon={<RefreshCw className="h-4 w-4" />}>
          {t("patient.newRequest.redaction.retake")}
        </Button>
      </div>
    );
  }

  return null;
}
