import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  XCircle,
} from "lucide-react";

import { useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/error-state";
import { Countdown } from "@/components/ui/countdown";
import { RequestStatusPill, RequestTypeBadge } from "@/components/ui/status-pill";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { PrescriptionImage } from "@/components/patient/prescription-image";
import { RequestResponses } from "@/components/patient/request-responses";
import { RequestTimeline } from "@/components/patient/request-timeline";
import {
  useAcceptResponse,
  useCancelAcceptance,
  useConfirmFulfillmentByPatient,
  useDeleteRequest,
  useExtendRequest,
  useRequestDetail,
  useRequestResponses,
  useUndoFulfillment,
} from "@/hooks/usePatientRequests";
import { useCountdownExpiry } from "@/hooks/useCountdownExpiry";
import { keys } from "@/api";
import { toHttpError } from "@/api/client";
import {
  allowedRequestActions,
  canExtend,
  hasAction,
  toRequestStateInput,
} from "@/lib/requestStateMachine";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/cn";
import { isFullPrescription } from "@/lib/prescription";
import { buildGoogleMapsDirectionsUrl } from "@/lib/maps";
import type { PatientResponseItem } from "@/types/domain";
import { useI18n } from "@/i18n";
import { toast } from "sonner";

/**
 * Request detail (F3.5/F3.7/F3.8/F3.9/F3.10/F3.11) — route /patient/request/:id.
 *
 * Wires the real /requests/{id} + /my-requests/{id}/responses endpoints into a
 * status-driven surface: a live countdown that auto-refreshes on expiry, the
 * state-machine-gated actions (extend / accept), the privacy-safe response
 * list, and a visual timeline. Replaces the F1 placeholder.
 */
export function PatientRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const detail = useRequestDetail(id);
  const responses = useRequestResponses(id);

  // F3.7: auto-refresh the detail query when the deadline crosses into the
  // past, so the backend's (scheduler-flipped) "expired" status shows without a
  // manual reload.
  const expiresAt = detail.data?.expires_at ?? null;
  useCountdownExpiry(expiresAt, {
    onExpire: () => {
      if (id) void queryClient.invalidateQueries({ queryKey: keys.requests.detail(id) });
    },
  });

  // Mutations + their confirmation dialogs.
  const extend = useExtendRequest();
  const accept = useAcceptResponse();
  const cancelAccept = useCancelAcceptance();
  const confirmByPatient = useConfirmFulfillmentByPatient();
  const undoFulfill = useUndoFulfillment();
  const deleteReq = useDeleteRequest();
  const [extendOpen, setExtendOpen] = useState(false);
  const [acceptTarget, setAcceptTarget] = useState<PatientResponseItem | null>(null);
  const [cancelAcceptOpen, setCancelAcceptOpen] = useState(false);
  const [confirmFulfillOpen, setConfirmFulfillOpen] = useState(false);
  const [undoFulfillOpen, setUndoFulfillOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (detail.isLoading) return <LoadingState />;
  if (detail.isError || !detail.data) {
    const httpError = detail.error ? toHttpError(detail.error) : null;
    if (httpError?.status === 404) {
      return (
        <ErrorState
          title={t("patient.detail.notFound")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/patient/requests">{t("patient.detail.back")}</Link>
            </Button>
          }
        />
      );
    }
    return (
      <ErrorState
        description={httpError?.message ?? "We couldn't load this request."}
        requestId={httpError?.requestId}
        action={
          <button
            onClick={() => void detail.refetch()}
            className="text-sm font-medium text-primary hover:underline"
          >
            Try again
          </button>
        }
      />
    );
  }

  const request = detail.data;
  const stateInput = toRequestStateInput(request);
  const actions = allowedRequestActions(stateInput);
  const responseCount = responses.data?.responses.length ?? 0;
  const expiredDeadline =
    request.status === "active" && new Date(request.expires_at).getTime() <= Date.now();
  // Deletable: active, expired, or pending manual review (the patient can
  // cancel a request before an admin reviews it). Fulfilled is a completed
  // transaction (locked); cancelled is terminal and won't appear here anyway.
  const canDeleteRequest =
    request.status === "active" ||
    request.status === "expired" ||
    request.status === "pending_manual_review";

  const onConfirmExtend = async () => {
    if (!id) return;
    setExtendOpen(false);
    await extend.mutateAsync(id);
  };

  const onConfirmAccept = async () => {
    if (!id || !acceptTarget) return;
    const target = acceptTarget;
    setAcceptTarget(null);
    await accept.mutateAsync({ responseId: target.id, requestId: id });
    // Navigation perk (F9.4): if the accepted pharmacy opted in, auto-open
    // Google Maps directions to its address. We use window.open with
    // noopener,noreferrer for app-to-app handoff on mobile and a new tab on
    // desktop. The address comes from the server-populated PatientResponseItem.
    if (
      target.navigation_perk_granted === true &&
      target.pharmacy_address
    ) {
      const url = buildGoogleMapsDirectionsUrl(target.pharmacy_address);
      window.open(url, "_blank", "noopener,noreferrer");
      toast.success(t("patient.detail.openedMaps"));
    }
  };

  const onConfirmCancelAccept = async () => {
    if (!id || !request.accepted_response_id) return;
    const responseId = request.accepted_response_id;
    setCancelAcceptOpen(false);
    await cancelAccept.mutateAsync({ responseId, requestId: id });
  };

  const onConfirmDelete = async () => {
    if (!id) return;
    setDeleteOpen(false);
    await deleteReq.mutateAsync(id);
    // After a hard delete this route no longer exists — go back to the list.
    navigate("/patient/requests", { replace: true });
  };

  const onConfirmConfirmFulfill = async () => {
    if (!id) return;
    setConfirmFulfillOpen(false);
    await confirmByPatient.mutateAsync(id);
  };

  const onConfirmUndoFulfill = async () => {
    if (!id) return;
    setUndoFulfillOpen(false);
    await undoFulfill.mutateAsync(id);
  };

  const fullRx = isFullPrescription(request);
  const typedDescription = request.description?.trim();
  const pageTitle = typedDescription || t("patient.detail.fullPrescriptionTitle");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={pageTitle}
        description={
          <span className="inline-flex items-center gap-2">
            {fullRx ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                data-testid="patient-detail-full-prescription-badge"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden />
                {t("patient.myRequests.fullPrescription")}
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                data-testid="patient-detail-medication-specified-badge"
              >
                {t("patient.myRequests.medicationSpecified")}
              </span>
            )}
            <RequestStatusPill status={request.status} />
            <RequestTypeBadge requestType={request.request_type} />
          </span>
        }
        back={
          <Button asChild variant="ghost" size="sm">
            <Link to="/patient/requests">
              <ArrowLeft className="h-4 w-4" /> {t("patient.detail.back")}
            </Link>
          </Button>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasAction(stateInput, "confirmFulfillment") ? (
              <Button
                variant="success"
                size="sm"
                loading={confirmByPatient.isPending}
                leftIcon={<Check className="h-4 w-4" />}
                onClick={() => setConfirmFulfillOpen(true)}
                data-testid="patient-confirm-fulfillment"
              >
                {t("patient.detail.confirmFulfillment")}
              </Button>
            ) : null}
            {hasAction(stateInput, "cancelAcceptance") ? (
              <Button
                variant="outline"
                size="sm"
                loading={cancelAccept.isPending}
                leftIcon={<XCircle className="h-4 w-4" />}
                onClick={() => setCancelAcceptOpen(true)}
              >
                {t("patient.detail.cancelAcceptance")}
              </Button>
            ) : null}
            {hasAction(stateInput, "undoFulfillment") ? (
              <Button
                variant="outline"
                size="sm"
                loading={undoFulfill.isPending}
                leftIcon={<RotateCcw className="h-4 w-4" />}
                onClick={() => setUndoFulfillOpen(true)}
                data-testid="patient-undo-fulfillment"
              >
                {t("patient.detail.undoFulfillment")}
              </Button>
            ) : null}
            {hasAction(stateInput, "extend") ? (
              <Button
                variant="outline"
                size="sm"
                loading={extend.isPending}
                leftIcon={<Timer className="h-4 w-4" />}
                onClick={() => setExtendOpen(true)}
                disabled={!canExtend(stateInput)}
              >
                {t("patient.detail.extend")}
              </Button>
            ) : null}
            {hasAction(stateInput, "createSimilar") ? (
              <Button asChild size="sm" leftIcon={<Plus className="h-4 w-4" />}>
                <Link to="/patient/request/new">{t("patient.detail.createSimilar")}</Link>
              </Button>
            ) : null}
            {canDeleteRequest ? (
              <Button
                variant="danger"
                size="sm"
                loading={deleteReq.isPending}
                leftIcon={<Trash2 className="h-4 w-4" />}
                onClick={() => setDeleteOpen(true)}
              >
                Delete
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left column: prescription + details */}
        <div className="flex flex-col gap-6 lg:col-span-2">
          {fullRx ? (
            <div
              className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/[0.04] px-4 py-2.5 text-sm text-primary"
              data-testid="patient-detail-full-prescription-hint"
            >
              <FileText className="h-4 w-4 shrink-0" aria-hidden />
              <span>{t("patient.detail.fullPrescriptionHint")}</span>
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4" aria-hidden />
                {t("patient.detail.prescription")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <PrescriptionImage
                key={request.id}
                requestId={request.id}
                alt={typedDescription || t("patient.detail.fullPrescriptionTitle")}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">{t("patient.detail.notes")}</CardTitle>
            </CardHeader>
            <CardContent>
              {typedDescription ? (
                <p className="whitespace-pre-wrap text-sm text-foreground">
                  {typedDescription}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  {t("patient.detail.noNotes")}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Responses */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">
                {t("patient.detail.responses")}
                {responseCount > 0 ? (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    ({responseCount})
                  </span>
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {request.status === "pending_manual_review" ? (
                <div
                  className="mb-4 flex items-start gap-2 rounded-md border border-info/30 bg-info/5 px-3 py-2 text-sm text-foreground"
                  role="status"
                  data-testid="pending-manual-review-notice"
                >
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
                  <span>Your prescription is being reviewed by an admin. Pharmacists will be notified once approved.</span>
                </div>
              ) : request.status === "pending_fulfillment" ? (
                <div
                  className="mb-4 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-sm text-foreground"
                  role="status"
                  data-testid="pending-fulfillment-notice"
                >
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                  <span>{t("patient.detail.pendingFulfillment")}</span>
                </div>
              ) : null}
              {responses.isLoading ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
              ) : responses.isError ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Couldn&apos;t load responses.
                </p>
              ) : (
                <RequestResponses
                  request={request}
                  responses={responses.data?.responses ?? []}
                  acceptingResponseId={accept.isPending ? accept.variables?.responseId ?? null : null}
                  onAccept={(r) => setAcceptTarget(r)}
                />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right column: countdown + meta + timeline */}
        <div className="flex flex-col gap-6">
          {/* Countdown / expiry panel */}
          <Card>
            <CardContent className="flex flex-col gap-3 p-5">
              {request.status === "active" ? (
                <CountdownBlock expiresAt={request.expires_at} expiredDeadline={expiredDeadline} />
              ) : request.status === "pending_manual_review" ? (
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Moderation
                  </span>
                  <span className="text-sm text-foreground">
                    An admin is reviewing your redacted prescription.
                  </span>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("patient.detail.expired")}
                  </span>
                  <span className="text-lg font-semibold text-foreground">
                    {formatDateTime(request.expires_at)}
                  </span>
                </div>
              )}
              <MetaRow icon={<CalendarClock className="h-3.5 w-3.5" />} label={t("patient.detail.created")}>
                {formatDateTime(request.created_at)}
              </MetaRow>
              <MetaRow icon={<Clock className="h-3.5 w-3.5" />} label={t("patient.detail.status")}>
                {request.status === "active"
                  ? "Active"
                  : request.status === "pending_manual_review"
                    ? "Under review"
                    : request.status}
              </MetaRow>
              <MetaRow icon={<Timer className="h-3.5 w-3.5" />} label="Extensions">
                {request.extension_count > 0
                  ? t("patient.detail.extensions", { count: request.extension_count })
                  : t("patient.detail.noExtensions")}
              </MetaRow>
            </CardContent>
          </Card>

          {/* Timeline */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">{t("patient.detail.timeline")}</CardTitle>
            </CardHeader>
            <CardContent>
              <RequestTimeline request={request} responseCount={responseCount} />
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Confirmations */}
      <ConfirmDialog
        open={extendOpen}
        onOpenChange={setExtendOpen}
        title={t("patient.detail.extendConfirmTitle")}
        description={t("patient.detail.extendConfirmBody")}
        confirmLabel={t("patient.detail.extendConfirmCta")}
        onConfirm={onConfirmExtend}
        loading={extend.isPending}
      />
      <ConfirmDialog
        open={cancelAcceptOpen}
        onOpenChange={setCancelAcceptOpen}
        title={t("patient.detail.cancelAcceptanceConfirmTitle")}
        description={t("patient.detail.cancelAcceptanceConfirmBody")}
        confirmLabel={t("patient.detail.cancelAcceptanceConfirmCta")}
        tone="danger"
        onConfirm={onConfirmCancelAccept}
        loading={cancelAccept.isPending}
      />
      <ConfirmDialog
        open={Boolean(acceptTarget)}
        onOpenChange={(o) => {
          if (!o) setAcceptTarget(null);
        }}
        title={t("patient.detail.acceptConfirmTitle")}
        description={t("patient.detail.acceptConfirmBody")}
        confirmLabel={t("patient.detail.acceptConfirmCta")}
        tone="success"
        onConfirm={onConfirmAccept}
        loading={accept.isPending}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this request?"
        description="This permanently removes the request and all pharmacy responses to it. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={onConfirmDelete}
        loading={deleteReq.isPending}
      />
      <ConfirmDialog
        open={confirmFulfillOpen}
        onOpenChange={setConfirmFulfillOpen}
        title={t("patient.detail.confirmFulfillmentTitle")}
        description={t("patient.detail.confirmFulfillmentBody")}
        confirmLabel={t("patient.detail.confirmFulfillmentCta")}
        tone="success"
        onConfirm={onConfirmConfirmFulfill}
        loading={confirmByPatient.isPending}
      />
      <ConfirmDialog
        open={undoFulfillOpen}
        onOpenChange={setUndoFulfillOpen}
        title={t("patient.detail.undoFulfillmentTitle")}
        description={t("patient.detail.undoFulfillmentBody")}
        confirmLabel={t("patient.detail.undoFulfillmentCta")}
        tone="danger"
        onConfirm={onConfirmUndoFulfill}
        loading={undoFulfill.isPending}
      />

      {/* Make `actions` visible to assistive tech as a region summary. */}
      <span className="sr-only" aria-live="polite">
        Available actions: {actions.join(", ")}
      </span>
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
      className={cn(
        "flex flex-col gap-1 rounded-lg p-3",
        expiredDeadline ? "bg-warning/10" : "bg-primary-50/50",
      )}
    >
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("patient.detail.expires")}
      </span>
      <Countdown expiresAt={expiresAt} variant="verbose" className="text-base font-semibold" />
      {expiredDeadline ? (
        <span className="text-xs text-warning">
          Time&apos;s up — responses are paused. Extend to reopen.
        </span>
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
