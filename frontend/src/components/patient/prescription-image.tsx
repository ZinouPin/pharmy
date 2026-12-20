import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { requestsApi } from "@/api";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useI18n } from "@/i18n";

export interface PrescriptionImageProps {
  requestId: string;
  /** Alt text for the image. */
  alt: string;
  className?: string;
}

/**
 * Authenticated prescription image (F3.5).
 *
 * Prescription photos are served behind auth (GET /requests/{id}/image) and
 * can't be put directly into <img src>. We fetch the blob with the bearer token
 * and render an object URL that's revoked on unmount (see useObjectUrl).
 *
 * On slow mobile-4G links the fetch can take 30s+; the underlying
 * `fetchBlobUrl` passes `timeout: 0` to axios so the image streams as long
 * as the network allows. When the fetch does fail (network drop, server
 * error, etc.) we surface a Retry button so the user doesn't have to
 * navigate back to the list and re-open the request.
 */
export function PrescriptionImage({ requestId, alt, className }: PrescriptionImageProps) {
  const { t } = useI18n();
  const path = requestsApi.imageUrl(requestId);
  const { url, loading, error, retry } = useObjectUrl(path);

  if (loading) {
    return (
      <div
        className="flex h-48 items-center justify-center rounded-lg border border-border bg-muted/30 text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
        {t("patient.detail.loadingImage")}
      </div>
    );
  }

  if (error || !url) {
    // Prefer the friendly timeout message; fall back to the generic image
    // error string for other failure kinds (HTTP 4xx/5xx, network drops).
    const isTimeout = error?.kind === "timeout";
    const message = isTimeout
      ? t("patient.detail.imageTimeout")
      : t("patient.detail.imageError");
    return (
      <div
        role="alert"
        className="flex h-48 flex-col items-center justify-center gap-3 rounded-lg border border-danger/30 bg-danger/5 text-sm text-danger"
      >
        <AlertTriangle className="h-5 w-5" aria-hidden />
        <p className="text-center">{message}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={retry}
          leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
        >
          {t("patient.detail.imageRetry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
      {/* eslint-disable-next-line jsx-a11y/img-redundant-alt -- alt is descriptive */}
      <img
        src={url}
        alt={alt}
        className={`h-auto w-full object-contain ${className ?? ""}`}
      />
    </div>
  );
}
