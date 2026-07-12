/**
 * Inline redaction status + preview, shown in place of the plain image
 * preview while `useRedactPrescription` is active.
 *
 * Three states render here:
 *  - ocr-running / redacting → spinner + progress + "Analyzing…"
 *  - done → success banner + the redacted image preview
 *  - error → danger banner (no-name-detected / ocr-failed), upload blocked
 *
 * The parent owns the Retake/Upload actions; this component just reports
 * status and shows the preview, calling the passed callbacks.
 */
import { AlertTriangle, Loader2, RefreshCw, ShieldCheck } from "lucide-react";

import { cn } from "@/lib/cn";
import { ProgressBar } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import type {
  RedactionError,
  RedactionStatus,
} from "@/hooks/useRedactPrescription";

export interface RedactionPreviewProps {
  status: RedactionStatus;
  progress: number;
  redactedUrl: string | null;
  error: RedactionError | null;
  onRetake: () => void;
}

export function RedactionPreview({
  status,
  progress,
  redactedUrl,
  error,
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
        {redactedUrl ? (
          <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
            {/* eslint-disable-next-line jsx-a11y/img-redundant-alt -- descriptive alt */}
            <img
              src={redactedUrl}
              alt={t("patient.newRequest.redaction.redactedAlt")}
              className="max-h-80 w-full object-contain"
            />
          </div>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onRetake} leftIcon={<RefreshCw className="h-4 w-4" />}>
          {t("patient.newRequest.redaction.retake")}
        </Button>
      </div>
    );
  }

  if (status === "error") {
    const title =
      error === "no-name-detected"
        ? t("patient.newRequest.redaction.noNameDetectedTitle")
        : t("patient.newRequest.redaction.ocrFailedTitle");
    const body =
      error === "no-name-detected"
        ? t("patient.newRequest.redaction.noNameDetectedBody")
        : t("patient.newRequest.redaction.ocrFailedBody");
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
