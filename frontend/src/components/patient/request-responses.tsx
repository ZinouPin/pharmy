import { CheckCircle2, MapPin, Navigation, ThumbsDown } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type {
  MedicationRequestRead,
  PatientResponseItem,
} from "@/types/domain";
import { useI18n } from "@/i18n";

export interface RequestResponsesProps {
  /** The owning request (for accepted-response highlighting + accept gating). */
  request: MedicationRequestRead;
  /** Patient-facing responses. Each row carries pharmacy_name + pharmacy_address
   *  populated by the backend so the patient knows which pharmacy replied. */
  responses: PatientResponseItem[];
  /** Whether accept is in flight for a given response id. */
  acceptingResponseId?: string | null;
  /** Called when the patient chooses to accept a response. */
  onAccept: (response: PatientResponseItem) => void;
}

/**
 * Patient-facing responses list (F3.9 / F3.10).
 *
 * Sorts accepted-first then newest, YES before NO. YES responses display
 * the responding pharmacy's name and address (populated server-side) so the
 * patient can identify where to go. NO responses are anonymised — the
 * patient sees a generic "A pharmacy responded — they don't have this
 * medication" line and an aggregate "{N} pharmacies can't fulfil this" pill
 * at the bottom, but never learns which specific pharmacy declined.
 * Pharmacist user-level identity (id, phone) is always hidden.
 * Accept is gated by the request state machine; the parent renders this
 * only while acceptance is allowed.
 */
export function RequestResponses({
  request,
  responses,
  acceptingResponseId,
  onAccept,
}: RequestResponsesProps) {
  const { t } = useI18n();

  const sorted = [...responses].sort((a, b) => {
    // Accepted response always first.
    if (request.accepted_response_id) {
      if (a.id === request.accepted_response_id) return -1;
      if (b.id === request.accepted_response_id) return 1;
    }
    // YES before NO.
    if (a.response_status !== b.response_status) {
      return a.response_status === "YES" ? -1 : 1;
    }
    // Newest first.
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  const noCount = responses.filter((r) => r.response_status === "NO").length;

  if (sorted.length === 0) {
    return (
      <EmptyState
        icon={MapPin}
        title={t("patient.detail.noResponsesTitle")}
        description={t("patient.detail.noResponsesBody")}
      />
    );
  }

  return (
    <>
      <ul className="flex flex-col gap-3">
        {sorted.map((r) => {
          const isAccepted = r.id === request.accepted_response_id;
          const available = r.response_status === "YES";
          return (
            <li
              key={r.id}
              className={cn(
                "flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between",
                isAccepted ? "border-success/40 bg-success/5" : "border-border bg-card",
              )}
            >
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 text-sm font-semibold",
                      available ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {available ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                    ) : (
                      <ThumbsDown className="h-4 w-4" aria-hidden />
                    )}
                    {available ? t("patient.detail.yesAvailable") : t("patient.detail.noAvailable")}
                  </span>
                  {isAccepted ? (
                    <Badge tone="success">{t("patient.detail.acceptedBadge")}</Badge>
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">
                  {t("patient.detail.respondedAt", { when: formatRelative(r.created_at) })}
                </span>
                {/* Anonymized line for NO responses (privacy: pharmacy identity hidden). */}
                {!available ? (
                  <span
                    className="mt-1 text-xs italic text-muted-foreground"
                    data-testid="response-anonymized-line"
                  >
                    {t("patient.detail.noResponseAnonymized")}
                  </span>
                ) : null}
                {/* Pharmacy reveal ONLY for YES responses — the patient needs to know
                    which pharmacy to go to. NO responses are anonymised so the
                    patient never learns which specific pharmacy declined. */}
                {available && (r.pharmacy_name || r.pharmacy_address) ? (
                  <div
                    className="mt-1 flex flex-col gap-0.5 rounded-md border border-border/60 bg-muted/30 px-3 py-2"
                    data-testid="response-pharmacy-block"
                  >
                    {r.pharmacy_name ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <span>
                          {t("patient.detail.pharmacyNameLabel")}: {r.pharmacy_name}
                        </span>
                        {r.navigation_perk_granted ? (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary"
                            title={t("patient.detail.directionsAvailable")}
                            data-testid="response-navigation-icon"
                          >
                            <Navigation className="h-3 w-3" aria-hidden />
                            {t("patient.detail.directionsBadge")}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                    {r.pharmacy_address ? (
                      <span className="inline-flex items-start gap-1.5 text-xs text-muted-foreground">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>
                          {t("patient.detail.pharmacyAddressLabel")}: {r.pharmacy_address}
                        </span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Accept only for available responses, when the state machine allows. */}
              {available && !isAccepted && request.status === "active" ? (
                <Button
                  size="sm"
                  loading={acceptingResponseId === r.id}
                  onClick={() => onAccept(r)}
                  className="shrink-0"
                >
                  {t("patient.detail.accept")}
                </Button>
              ) : isAccepted ? (
                <span className="text-xs text-success sm:text-right">
                  {t("patient.detail.acceptedNotice")}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {noCount > 0 ? (
        <div
          className="mt-4 flex items-center gap-2 rounded-md border border-border/50 bg-muted/30 px-4 py-2.5"
          data-testid="cannot-fulfill-aggregate"
        >
          <ThumbsDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-sm text-muted-foreground">
            {t("patient.detail.cannotFulfillCount", { count: noCount })}
          </span>
        </div>
      ) : null}
    </>
  );
}
