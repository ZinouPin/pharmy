import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarClock, Check, Clock, CreditCard, FileText, Pill, RotateCcw, Timer, XCircle } from "lucide-react";

import { keys } from "@/api";
import { toHttpError } from "@/api/client";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { Countdown } from "@/components/ui/countdown";
import { RequestStatusPill, RequestTypeBadge } from "@/components/ui/status-pill";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { PrescriptionImage } from "@/components/patient/prescription-image";
import { RequestBanner } from "@/components/pharmacist/request-banner";
import { ResponseControls } from "@/components/pharmacist/response-controls";
import {
  useCancelMyResponse,
  useConfirmFulfillment,
  useMyResponseFor,
  usePharmacistRequest,
  useUndoFulfillment,
} from "@/hooks/usePharmacistFeed";
import { useCountdownExpiry } from "@/hooks/useCountdownExpiry";
import { formatDateTime } from "@/lib/time";
import { isFullPrescription } from "@/lib/pharmacist";
import { useI18n } from "@/i18n";

/**
 * Pharmacist feed detail (F4.2 / F4.3 / F4.4 / F4.5) — route
 * /pharmacist/request/:id.
 *
 * Sources the privacy-safe request via GET /requests/search (GET /requests/{id}
 * is patient-only and 403s pharmacists), renders the authenticated image
 * (GET /requests/{id}/image, which explicitly allows approved pharmacists), and
 * shows the YES/NO response controls. The countdown auto-refreshes the query on
 * expiry so the backend's flipped status shows without a manual reload.
 */
export function PharmacistRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const detail = usePharmacistRequest(id);
  const mine = useMyResponseFor(id);
  const confirmFulfillment = useConfirmFulfillment();
  const cancelMyResponse = useCancelMyResponse();
  const undoFulfillment = useUndoFulfillment();
  const [confirmFulfillmentOpen, setConfirmFulfillmentOpen] = useState(false);
  const [cancelMyResponseOpen, setCancelMyResponseOpen] = useState(false);
  const [undoFulfillmentOpen, setUndoFulfillmentOpen] = useState(false);

  // F4.3: auto-refresh the detail query when the deadline crosses, so the
  // backend's scheduler-flipped "expired" status shows without a manual reload.
  const expiresAt = detail.data?.expiresAt ?? null;
  useCountdownExpiry(expiresAt, {
    onExpire: () => {
      if (id) void queryClient.invalidateQueries({ queryKey: keys.requests.pharmacistDetail(id) });
    },
  });

  if (detail.isLoading) return <LoadingState />;
  if (detail.isError) {
    const httpError = toHttpError(detail.error);
    return (
      <ErrorState
        title={t("errors.generic")}
        description={httpError.message}
        requestId={httpError.requestId}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/pharmacist/feed">{t("pharmacist.detail.back")}</Link>
          </Button>
        }
      />
    );
  }

  // No match for this id in the privacy-safe search results.
  if (!detail.data) {
    return (
      <ErrorState
        title={t("pharmacist.detail.notFound")}
        description={t("pharmacist.detail.notFoundBody")}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/pharmacist/feed">{t("pharmacist.detail.back")}</Link>
          </Button>
        }
      />
    );
  }

  const request = detail.data;
  const isActive = request.status === "active";
  const expiredDeadline = isActive && new Date(request.expiresAt).getTime() <= Date.now();
  // Distinguish a full-prescription photo (no typed description) from a
  // request with a typed medication name. Without this, the page title
  // would read "Untitled prescription request" and the pharmacist would
  // think the request is broken/empty.
  const fullRx = isFullPrescription(request);
  const pageTitle =
    request.description?.trim() ||
    (request.requestType === "medication" ? "" : t("pharmacist.detail.fullPrescriptionTitle"));
  // Phase 17 — useMyResponseFor now fetches from the server, so `mine.data`
  // is `PharmacyResponseRead | null | undefined`. Use it directly to drive
  // both the "responded?" flag and the CTA gating.
  const myResponse = mine.data ?? null;
  const existingResponse = myResponse?.response_status ?? null;
  const myResponseId = myResponse?.id ?? null;
  const closed = !isActive;
  // Phase 17 — the "Mark fulfilled" CTA appears only when this pharmacist's
  // response is the one the patient accepted. Comparison is by response id;
  // the patient's accepted_response_id is on the privacy-safe public item.
  const canMarkFulfilled =
    request.status === "pending_fulfillment" &&
    myResponseId !== null &&
    request.acceptedResponseId === myResponseId;
  // Phase 17 — the "Cancel / withdraw" CTA is the inverse: visible to the
  // accepted pharmacist only while the request is still in pending state and
  // they haven't yet confirmed fulfilment. Lets a pharmacy bail when they
  // realise they can't actually fulfil the prescription.
  const canCancelMyResponse =
    request.status === "pending_fulfillment" &&
    myResponseId !== null &&
    request.acceptedResponseId === myResponseId;
  // Phase 17 (extended) — once the request is fulfilled, the accepted
  // pharmacy can re-open it on their own. Capped by fulfillment_cycles
  // on the backend (the 3rd confirm attempt fails), but undo itself is
  // always available here.
  const canUndoFulfilled =
    request.status === "fulfilled" &&
    myResponseId !== null &&
    request.acceptedResponseId === myResponseId;

  const onConfirmMarkFulfilled = async () => {
    if (!id) return;
    setConfirmFulfillmentOpen(false);
    await confirmFulfillment.mutateAsync(id);
  };

  const onConfirmCancelMyResponse = async () => {
    if (!id) return;
    setCancelMyResponseOpen(false);
    await cancelMyResponse.mutateAsync(id);
  };

  const onConfirmUndoFulfillment = async () => {
    if (!id) return;
    setUndoFulfillmentOpen(false);
    await undoFulfillment.mutateAsync(id);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={pageTitle}
        description={
          <span className="inline-flex items-center gap-2">
            {fullRx ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                data-testid="detail-full-prescription-badge"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden />
                {t("pharmacist.detail.fullPrescriptionBadge")}
              </span>
            ) : null}
            <RequestStatusPill status={request.status} />
          </span>
        }
        back={
          <Button asChild variant="ghost" size="sm">
            <Link to="/pharmacist/feed">
              <ArrowLeft className="h-4 w-4" /> {t("pharmacist.detail.back")}
            </Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="p-4 sm:p-5">
          <RequestBanner
            icon={
              fullRx ? (
                <FileText className="h-6 w-6" aria-hidden />
              ) : (
                <Pill className="h-6 w-6" aria-hidden />
              )
            }
            isNew={isActive && !existingResponse}
            newLabel={t("pharmacist.feedItem.bannerNew")}
            title={
              isActive && !existingResponse
                ? fullRx
                  ? t("pharmacist.feedItem.bannerTitlePrescription")
                  : t("pharmacist.feedItem.bannerTitle")
                : pageTitle
            }
            subtitle={
              isActive && !existingResponse ? (
                <>
                  {t("pharmacist.feedItem.bannerSubtitlePrefix")}
                  <span className="font-medium text-primary">
                    {t("pharmacist.feedItem.bannerSubtitleHighlight")}
                  </span>
                </>
              ) : undefined
            }
            chevron={false}
            chips={
              <>
                <RequestStatusPill status={request.status} />
                <RequestTypeBadge requestType={request.requestType} />
                {isActive ? (
                  <Countdown expiresAt={request.expiresAt} className="text-xs" />
                ) : null}
                {request.withChifa ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    <CreditCard className="h-3 w-3" aria-hidden />
                    {t("pharmacist.feedItem.withChifa")}
                  </span>
                ) : null}
              </>
            }
          />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left: prescription + notes */}
        <div className="flex flex-col gap-6 lg:col-span-2">
          {fullRx ? (
            <div
              className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/[0.04] px-4 py-2.5 text-sm text-primary"
              data-testid="detail-full-prescription-hint"
            >
              <FileText className="h-4 w-4 shrink-0" aria-hidden />
              <span>{t("pharmacist.detail.fullPrescriptionHint")}</span>
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4" aria-hidden />
                {t("pharmacist.detail.prescription")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <PrescriptionImage
                key={request.id}
                requestId={request.id}
                alt={request.description?.trim() || t("pharmacist.detail.fullPrescriptionTitle")}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">{t("pharmacist.detail.notes")}</CardTitle>
            </CardHeader>
            <CardContent>
              {request.description?.trim() ? (
                <p className="whitespace-pre-wrap text-sm text-foreground">
                  {request.description.trim()}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  {t("pharmacist.detail.noNotes")}
                </p>
              )}
            </CardContent>
          </Card>

          <ResponseControls
            requestId={request.id}
            existingResponse={existingResponse}
            closed={closed}
            closedReason={closed ? t("pharmacist.detail.closed") : undefined}
          />

          {/* Phase 17 — "Mark fulfilled" CTA, only for the accepted pharmacist. */}
          {canMarkFulfilled ? (
            <Card>
              <CardContent className="flex flex-col gap-3 p-5">
                <div className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-success" aria-hidden />
                  <span className="text-sm font-semibold text-foreground">
                    {t("pharmacist.detail.markFulfilledTitle")}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("pharmacist.detail.markFulfilledBody")}
                </p>
                <Button
                  variant="success"
                  block
                  loading={confirmFulfillment.isPending}
                  leftIcon={<Check className="h-4 w-4" />}
                  onClick={() => setConfirmFulfillmentOpen(true)}
                >
                  {t("pharmacist.detail.markFulfilled")}
                </Button>
                {canCancelMyResponse ? (
                  <Button
                    variant="outline"
                    block
                    loading={cancelMyResponse.isPending}
                    leftIcon={<XCircle className="h-4 w-4" />}
                    onClick={() => setCancelMyResponseOpen(true)}
                    data-testid="pharmacist-cancel-my-response"
                  >
                    {t("pharmacist.detail.cancelMyResponse")}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {/* Phase 17 (extended) — undo-fulfilment CTA for the accepted
              pharmacist on a fulfilled request. Re-opens the request so
              the patient can re-accept a different response. */}
          {canUndoFulfilled ? (
            <Card>
              <CardContent className="flex flex-col gap-3 p-5">
                <div className="flex items-center gap-2">
                  <RotateCcw className="h-4 w-4 text-warning" aria-hidden />
                  <span className="text-sm font-semibold text-foreground">
                    {t("pharmacist.detail.undoFulfillmentTitle")}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("pharmacist.detail.undoFulfillmentBody")}
                </p>
                <Button
                  variant="outline"
                  block
                  loading={undoFulfillment.isPending}
                  leftIcon={<RotateCcw className="h-4 w-4" />}
                  onClick={() => setUndoFulfillmentOpen(true)}
                  data-testid="pharmacist-undo-fulfillment"
                >
                  {t("pharmacist.detail.undoFulfillment")}
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* Right: countdown + meta */}
        <div className="flex flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              {isActive ? (
                <CountdownBlock expiresAt={request.expiresAt} expiredDeadline={expiredDeadline} />
              ) : (
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("pharmacist.detail.expired")}
                  </span>
                  <span className="text-lg font-semibold text-foreground">
                    {formatDateTime(request.expiresAt)}
                  </span>
                </div>
              )}
              <MetaRow icon={<CalendarClock className="h-3.5 w-3.5" />} label={t("pharmacist.detail.created")}>
                {formatDateTime(request.createdAt)}
              </MetaRow>
              <MetaRow icon={<Clock className="h-3.5 w-3.5" />} label={t("pharmacist.detail.status")}>
                {request.status}
              </MetaRow>
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmFulfillmentOpen}
        onOpenChange={setConfirmFulfillmentOpen}
        title={t("pharmacist.detail.confirmFulfillmentTitle")}
        description={t("pharmacist.detail.confirmFulfillmentBody")}
        confirmLabel={t("pharmacist.detail.confirmFulfillmentCta")}
        tone="success"
        onConfirm={onConfirmMarkFulfilled}
        loading={confirmFulfillment.isPending}
      />
      <ConfirmDialog
        open={cancelMyResponseOpen}
        onOpenChange={setCancelMyResponseOpen}
        title={t("pharmacist.detail.cancelMyResponseConfirmTitle")}
        description={t("pharmacist.detail.cancelMyResponseConfirmBody")}
        confirmLabel={t("pharmacist.detail.cancelMyResponseConfirmCta")}
        tone="danger"
        onConfirm={onConfirmCancelMyResponse}
        loading={cancelMyResponse.isPending}
      />
      <ConfirmDialog
        open={undoFulfillmentOpen}
        onOpenChange={setUndoFulfillmentOpen}
        title={t("pharmacist.detail.undoFulfillmentTitle")}
        description={t("pharmacist.detail.undoFulfillmentBody")}
        confirmLabel={t("pharmacist.detail.undoFulfillmentCta")}
        tone="danger"
        onConfirm={onConfirmUndoFulfillment}
        loading={undoFulfillment.isPending}
      />
    </div>
  );
}

/* ----------------------------------------------------------- sub-blocks */

function CountdownBlock({
  expiresAt,
  expiredDeadline,
}: {
  expiresAt: string;
  expiredDeadline: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className={
        expiredDeadline
          ? "flex flex-col gap-1 rounded-lg bg-warning/10 p-3"
          : "flex flex-col gap-1 rounded-lg bg-primary-50/50 p-3"
      }
    >
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("pharmacist.detail.expires")}
      </span>
      <Countdown expiresAt={expiresAt} variant="verbose" className="text-base font-semibold" />
      {expiredDeadline ? (
        <span className="text-xs text-warning">{t("pharmacist.detail.closed")}</span>
      ) : null}
    </div>
  );
}

function MetaRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="font-medium capitalize text-foreground">{children}</span>
    </div>
  );
}
