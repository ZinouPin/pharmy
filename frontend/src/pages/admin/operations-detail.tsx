/**
 * Admin Operations single-request detail page (F10).
 *
 * Read-only view of every request — patient info, images,
 * AI compliance report, all responses, complete timeline.
 *
 * Admin interventions (approve / reject compliance review,
 * approve / reject manual review) live on the existing
 * `/admin/compliance-reviews/{id}` and `/admin/manual-reviews/{id}`
 * routes. From this page admins can JUMP to those routes via
 * a "Open in review" button when the request is in a review
 * status.
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Bot,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Pill,
  ShieldCheck,
  User,
  XCircle,
} from "lucide-react";

import { toHttpError } from "@/api";
import { useAdminOperationsRequestDetail } from "@/hooks/useAdminOperations";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { formatDateTime, formatRelative } from "@/lib/time";
import { cn } from "@/lib/cn";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export function AdminOperationsRequestDetailPage() {
  const { requestId } = useParams<{ requestId: string }>();
  const detailQuery = useAdminOperationsRequestDetail(requestId);

  if (detailQuery.isLoading) {
    return <DetailSkeleton />;
  }
  if (detailQuery.isError || !detailQuery.data) {
    const httpError = detailQuery.error
      ? toHttpError(detailQuery.error)
      : null;
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Request not found"
          backTo="/admin/operations"
        />
        <ErrorState
          description="We couldn't load this request."
          requestId={httpError?.requestId}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/operations">
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
                Back to operations
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const detail = detailQuery.data;
  const showComplianceLink =
    detail.status === "compliance_review_pending";
  const showManualLink = detail.status === "pending_manual_review";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`Request ${detail.id.slice(0, 8)}`}
        description={
          detail.description ??
          `A ${detail.request_type} request submitted on ${formatDateTime(detail.created_at)}.`
        }
        backTo="/admin/operations"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={detail.status} />
            <TypeBadge type={detail.request_type} />
            {showComplianceLink ? (
              <Button asChild size="sm">
                <Link to={`/admin/compliance-reviews/${detail.id}`}>
                  <ShieldCheck className="mr-2 h-4 w-4" aria-hidden />
                  Open in compliance review
                  <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden />
                </Link>
              </Button>
            ) : null}
            {showManualLink ? (
              <Button asChild size="sm">
                <Link to={`/admin/manual-reviews/${detail.id}`}>
                  <Eye className="mr-2 h-4 w-4" aria-hidden />
                  Open in manual review
                  <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden />
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Patient identity card (admin has full visibility) */}
        <Card>
          <CardHeader>
            <CardTitle>Patient</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <InfoRow icon={User} label="Name" value={detail.patient_name ?? "—"} />
            <InfoRow
              icon={MapPin}
              label="Phone"
              value={detail.patient_phone ?? "—"}
            />
            <InfoRow
              icon={CalendarClock}
              label="Submitted"
              value={formatDateTime(detail.created_at)}
            />
            <InfoRow
              icon={CalendarClock}
              label="Expires"
              value={formatDateTime(detail.expires_at)}
            />
            <InfoRow
              icon={CheckCircle2}
              label="Fulfilled"
              value={detail.fulfilled_at ? formatDateTime(detail.fulfilled_at) : "—"}
            />
            <InfoRow
              icon={Bot}
              label="Fan-out reach"
              value={`${detail.fanned_out_to_count} pharmacies`}
            />
            <InfoRow
              icon={ClipboardList}
              label="Responses"
              value={`${detail.yes_responses} YES · ${detail.no_responses} NO`}
            />
          </CardContent>
        </Card>

        {/* Image card */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Prescription image</CardTitle>
          </CardHeader>
          <CardContent>
            <RequestImage imagePath={`/admin/operations/requests/${detail.id}/image`} />
          </CardContent>
        </Card>
      </div>

      {/* AI compliance report */}
      {detail.compliance_report ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-info" aria-hidden />
              <CardTitle>AI compliance report</CardTitle>
              {detail.compliance_provider ? (
                <Badge tone="info">{detail.compliance_provider}</Badge>
              ) : null}
              {detail.compliance_checked_at ? (
                <span className="text-xs text-muted-foreground">
                  checked {formatRelative(detail.compliance_checked_at)}
                </span>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {Object.entries(detail.compliance_report).map(([k, v]) => {
                const detected = v?.detected ?? false;
                const confidence = v?.confidence ?? 0;
                return (
                  <div
                    key={k}
                    className={cn(
                      "flex items-center justify-between rounded-md border p-3 text-sm",
                      detected
                        ? "border-warning/40 bg-warning/5"
                        : "border-border bg-card",
                    )}
                  >
                    <div>
                      <p className="font-medium capitalize">
                        {k.replace(/_/g, " ")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {detected ? "Detected" : "Not detected"} ·{" "}
                        {(confidence * 100).toFixed(0)}% confidence
                      </p>
                    </div>
                    {detected ? (
                      <Badge tone="warning">Flagged</Badge>
                    ) : (
                      <Badge tone="success">OK</Badge>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Responses */}
      <Card>
        <CardHeader>
          <CardTitle>Pharmacy responses</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.responses.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No pharmacy has responded yet.
            </p>
          ) : (
            <ul className="divide-y" aria-label="Pharmacy responses">
              {detail.responses.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
                  data-testid={`response-${r.id}`}
                >
                  <span
                    className={cn(
                      "flex h-7 w-7 flex-none items-center justify-center rounded-full",
                      r.response_status === "YES"
                        ? "bg-success/15 text-success"
                        : "bg-danger/15 text-danger",
                    )}
                    aria-hidden
                  >
                    {r.response_status === "YES" ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {r.pharmacy_name ?? "Unknown pharmacy"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.pharmacist_name ?? "—"} ·{" "}
                      {formatRelative(r.response_at)}
                    </p>
                  </div>
                  <Badge tone={r.response_status === "YES" ? "success" : "danger"}>
                    {r.response_status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Timeline */}
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.timeline.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No events recorded.
            </p>
          ) : (
            <ol className="relative ml-3 space-y-3 border-l border-border pl-4">
              {detail.timeline.map((t) => (
                <li key={`${t.kind}-${t.id}-${t.occurred_at}`} className="relative">
                  <span className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-primary" />
                  <div className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium">{t.title}</span>
                      <span
                        className="text-xs text-muted-foreground"
                        title={formatDateTime(t.occurred_at)}
                      >
                        {formatRelative(t.occurred_at)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t.description}
                    </p>
                    {t.actor_name ? (
                      <p className="text-xs text-muted-foreground">
                        by {t.actor_name}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================================
// small composites
// ============================================================================

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "fulfilled"
      ? "success"
      : status === "cancelled" || status === "expired"
        ? "neutral"
        : status === "active"
          ? "primary"
          : status === "pending_fulfillment"
            ? "warning"
            : status === "compliance_review_pending" || status === "pending_manual_review"
              ? "info"
              : "neutral";
  return (
    <Badge tone={tone}>
      {status.replace(/_/g, " ")}
    </Badge>
  );
}

function TypeBadge({ type }: { type: "prescription" | "medication" }) {
  if (type === "medication") {
    return (
      <Badge tone="primary">
        <Pill className="mr-1 h-3 w-3" aria-hidden />
        Medication
      </Badge>
    );
  }
  return (
    <Badge tone="info">
      <ClipboardList className="mr-1 h-3 w-3" aria-hidden />
      Prescription
    </Badge>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof User;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 flex-none text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="truncate text-sm">{value}</p>
      </div>
    </div>
  );
}

function RequestImage({ imagePath }: { imagePath: string }) {
  const obj = useObjectUrl(imagePath);
  const [error, setError] = useState(false);

  // Bust the cache when the path changes (a redacted image replaces
  // the file under the same URL — see AGENTS.md cache-buster invariant).
  const cacheBuster = useMemo(() => {
    return obj.url ? `?v=${Date.now()}` : "";
  }, [obj.url]);

  if (obj.isLoading) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
        Loading image…
      </div>
    );
  }
  if (obj.error || error || !obj.url) {
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
        <ImageIcon className="h-5 w-5 opacity-40" aria-hidden />
        <span>Image not available (file may have been auto-purged).</span>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-md border border-border bg-muted/20">
      <img
        src={`${obj.url}${cacheBuster}`}
        alt="Request"
        className="mx-auto max-h-[500px] object-contain"
        onError={() => setError(true)}
      />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Loading request…" backTo="/admin/operations" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardContent className="space-y-3 p-4">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-6 w-40" />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardContent className="p-4">
            <Skeleton className="h-48 w-full" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
