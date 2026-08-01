import { memo } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, CreditCard, FileText, MapPin, MessageSquare, Pill, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/time";
import { Card, CardContent } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { RequestStatusPill, RequestTypeBadge } from "@/components/ui/status-pill";
import { formatWilayaCodes, useWilayas } from "@/lib/algeria";
import { isFullPrescription } from "@/lib/prescription";
import { useI18n } from "@/i18n";
import type { MedicationRequestRead } from "@/types/domain";

export interface RequestCardProps {
  request: MedicationRequestRead;
  /** Optional response count badge (from the privacy-safe responses list). */
  responseCount?: number;
  /** Optional delete handler. When provided (and the status allows it), a
   *  trash button renders OUTSIDE the navigation link so deleting doesn't
   *  also navigate to the detail page. The handler receives the request so
   *  callers can pass a stable `setState` setter directly (instead of a
   *  per-row arrow function, which would defeat `React.memo`). */
  onDelete?: (request: MedicationRequestRead) => void;
  /** Loading state for the per-row delete (disables + spins the button). */
  deleting?: boolean;
}

/**
 * Compact card for a request in the "My requests" list (F3.4).
 *
 * Whole card is a link to the detail page (touch target friendly). The
 * countdown only renders while the request is active; terminal statuses show
 * their absolute expiry date instead.
 *
 * Memoised so a parent re-render (e.g. React Query polling refetch returning
 * the same data) doesn't re-render every visible card. The `request` prop
 * comes from a stable React Query cache reference; `responseCount` /
 * `deleting` are primitives; `onDelete` should be a `useCallback` in the
 * parent (the `usePatientRequests` / `pages/patient/requests.tsx` patterns
 * already do this) so the shallow comparator sees a stable reference.
 *
 * Note: `useWilayas()` runs internally per-card and triggers a re-render when
 * the wilaya list loads — this is correct behaviour (we want the wilaya names
 * to display once loaded) and React.memo does not block it.
 */
export const RequestCard = memo(function RequestCard({
  request,
  responseCount,
  onDelete,
  deleting = false,
}: RequestCardProps) {
  const { wilayas } = useWilayas();
  const { t } = useI18n();
  const isActive = request.status === "active";
  // Review statuses are masked on patient surfaces: the request is not yet
  // visible to pharmacists, and the moderation/compliance queue must not leak.
  const inReview =
    request.status === "pending_manual_review" || request.status === "compliance_review_pending";
  const fullRx = isFullPrescription(request);
  const typedDescription = request.description?.trim();
  // Title: typed medication name when present, otherwise the generic
  // "Full prescription" label so the card never reads as broken/empty.
  // For medication requests the "Full prescription" label doesn't apply
  // (the photo IS the medication, and the type badge already says "Medication").
  const title =
    typedDescription ||
    (request.request_type === "medication" ? "" : t("patient.myRequests.fullPrescription"));
  // Delete is allowed only on active/expired; fulfilled is a completed
  // transaction and must be preserved.
  const canDelete = onDelete && (request.status === "active" || request.status === "expired");

  return (
    <Card className="transition-colors hover:border-primary/40 focus-within:border-primary/40">
      <CardContent className="p-4">
        <div className="flex items-stretch gap-2">
          <Link
            to={`/patient/request/${request.id}`}
            className="flex flex-1 flex-col gap-3 focus-visible:outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                {fullRx ? (
                  <span
                    className="inline-flex w-fit items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-sm font-semibold text-primary"
                    data-testid="request-card-full-prescription"
                  >
                    <FileText className="h-4 w-4" aria-hidden />
                    {t("patient.myRequests.fullPrescription")}
                  </span>
                ) : (
                  <span className="line-clamp-2 text-sm font-semibold text-foreground">
                    {typedDescription}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {t("patient.requestCard.created", { date: formatDate(request.created_at) })}
                </span>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <RequestStatusPill status={inReview ? "active" : request.status} />
              <RequestTypeBadge requestType={request.request_type} />
              {isActive ? (
                <Countdown expiresAt={request.expires_at} className="text-xs" />
              ) : (
                <span className="text-xs text-muted-foreground">
                  {request.status === "expired" ||
                  request.status === "fulfilled" ||
                  request.status === "pending_fulfillment"
                    ? formatDate(request.expires_at)
                    : null}
                </span>
              )}
              {request.with_chifa ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success",
                  )}
                >
                  <CreditCard className="h-3 w-3" aria-hidden />
                  {t("patient.requestCard.avecChifa")}
                </span>
              ) : (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground",
                  )}
                >
                  {t("patient.requestCard.sansChifa")}
                </span>
              )}
              {!fullRx ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  data-testid="request-card-medication-specified"
                >
                  <Pill className="h-3 w-3" aria-hidden />
                  {t("patient.myRequests.medicationSpecified")}
                </span>
              ) : null}
              {request.wilaya_codes.length > 0 ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                  title={t("patient.requestCard.diffusedTo", { wilayas: formatWilayaCodes(wilayas, request.wilaya_codes) })}
                >
                  <MapPin className="h-3 w-3" aria-hidden />
                  {request.wilaya_codes.length === 1
                    ? formatWilayaCodes(wilayas, request.wilaya_codes)
                    : t("patient.requestCard.wilayaCount", { count: String(request.wilaya_codes.length) })}
                </span>
              ) : null}
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground",
                )}
              >
                <MessageSquare className="h-3 w-3" aria-hidden />
                {responseCount && responseCount > 0
                  ? responseCount === 1
                    ? t("patient.requestCard.oneResponse")
                    : t("patient.requestCard.responses", { count: String(responseCount) })
                  : t("patient.requestCard.noResponses")}
              </span>
            </div>
          </Link>

          {canDelete ? (
            <button
              type="button"
              onClick={() => onDelete?.(request)}
              disabled={deleting}
              aria-label={t("patient.requestCard.deleteAria", { title })}
              title={t("patient.requestCard.deleteTitle")}
              className="flex shrink-0 items-center self-center rounded-md p-2 text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
});
