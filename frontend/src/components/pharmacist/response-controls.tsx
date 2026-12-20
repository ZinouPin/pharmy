import { useState } from "react";
import { Check, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ResponseStatusPill } from "@/components/ui/status-pill";
import { useRespondToRequest } from "@/hooks/usePharmacistFeed";
import { useI18n } from "@/i18n";
import type { ResponseStatus } from "@/types/domain";

export interface ResponseControlsProps {
  requestId: string;
  /** The pharmacist's own response when already submitted this session. */
  existingResponse: ResponseStatus | null;
  /** Disable responding (e.g. the request is no longer active). */
  closed?: boolean;
  closedReason?: string;
}

/**
 * YES/NO response controls (F4.4 / F4.5) for the pharmacist feed detail.
 *
 * Two states:
 *  - not yet responded → Available / Not available buttons, each opening a
 *    confirmation dialog before the POST (irreversible — backend uniqueness).
 *  - already responded → controls disabled, the existing response shown.
 *
 * The backend enforces one-response-per-pharmacist-per-request (409); this UX
 * mirrors that by disabling once a response is known. Security is never trusted
 * to the client — a stale client state is corrected by the 409 handler.
 */
export function ResponseControls({
  requestId,
  existingResponse,
  closed,
  closedReason,
}: ResponseControlsProps) {
  const { t } = useI18n();
  const respond = useRespondToRequest();
  const [pending, setPending] = useState<ResponseStatus | null>(null);

  const alreadyResponded = existingResponse !== null;
  const disabled = alreadyResponded || closed === true;

  const onConfirm = async () => {
    if (!pending) return;
    const choice = pending;
    setPending(null);
    await respond.mutateAsync({ requestId, responseStatus: choice });
  };

  // Already responded: show the existing status, controls disabled.
  if (alreadyResponded && existingResponse) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-3 p-5">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-foreground">
              {t("pharmacist.detail.yourResponse")}
            </span>
            <div className="flex items-center gap-2">
              <ResponseStatusPill status={existingResponse} />
              <span className="text-sm text-muted-foreground">
                {existingResponse === "YES"
                  ? t("pharmacist.detail.youRespondedYes")
                  : t("pharmacist.detail.youRespondedNo")}
              </span>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled leftIcon={<Check className="h-4 w-4" />}>
              {t("pharmacist.respond.available")}
            </Button>
            <Button variant="outline" size="sm" disabled leftIcon={<X className="h-4 w-4" />}>
              {t("pharmacist.respond.notAvailable")}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-5">
        <span className="text-sm font-semibold text-foreground" id={`respond-${requestId}`}>
          {t("pharmacist.detail.responseSection")}
        </span>

        {closed ? (
          <p className="text-sm text-muted-foreground" role="status">
            {closedReason ?? t("pharmacist.detail.closed")}
          </p>
        ) : null}

        <div
          className="flex flex-col gap-2 sm:flex-row"
          role="group"
          aria-labelledby={`respond-${requestId}`}
        >
          <Button
            variant="success"
            block
            disabled={disabled}
            loading={respond.isPending && pending === "YES"}
            leftIcon={<Check className="h-4 w-4" />}
            onClick={() => setPending("YES")}
          >
            {t("pharmacist.respond.available")}
          </Button>
          <Button
            variant="danger"
            block
            disabled={disabled}
            loading={respond.isPending && pending === "NO"}
            leftIcon={<X className="h-4 w-4" />}
            onClick={() => setPending("NO")}
          >
            {t("pharmacist.respond.notAvailable")}
          </Button>
        </div>

        {/* Live region: announces the in-flight submission to assistive tech. */}
        <p className="sr-only" aria-live="polite">
          {respond.isPending ? "Submitting your response…" : ""}
        </p>

        <ConfirmDialog
          open={pending !== null}
          onOpenChange={(o) => {
            if (!o) setPending(null);
          }}
          title={
            pending === "YES"
              ? t("pharmacist.respond.confirmAvailableTitle")
              : t("pharmacist.respond.confirmNotAvailableTitle")
          }
          description={
            pending === "YES"
              ? t("pharmacist.respond.confirmAvailableBody")
              : t("pharmacist.respond.confirmNotAvailableBody")
          }
          confirmLabel={t("pharmacist.respond.confirmYes")}
          tone={pending === "YES" ? "success" : "danger"}
          onConfirm={onConfirm}
          loading={respond.isPending}
        />
      </CardContent>
    </Card>
  );
}
