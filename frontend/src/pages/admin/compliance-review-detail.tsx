import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";

import { toHttpError } from "@/api/client";
import { complianceReviewsApi } from "@/api";
import {
  useComplianceReviewDetail,
  useApproveComplianceReview,
  useRejectComplianceReview,
  useHeartbeatComplianceReview,
  useRedactComplianceReview,
} from "@/hooks/useComplianceReviews";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { RedactionEditor } from "@/components/patient/RedactionEditor";
import { type RedactionZone, redactToBlob } from "@/lib/prescriptionRedaction";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import type { ComplianceIndicatorResult } from "@/types/domain";

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-64 w-full rounded-lg" />
      <div className="flex gap-3">
        <Skeleton className="h-10 w-24" />
        <Skeleton className="h-10 w-24" />
      </div>
    </div>
  );
}

export function AdminComplianceReviewDetailPage() {
  const { reviewId } = useParams<{ reviewId: string }>();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useComplianceReviewDetail(reviewId ?? "");
  const approveMutation = useApproveComplianceReview();
  const rejectMutation = useRejectComplianceReview();
  const redactMutation = useRedactComplianceReview();
  const heartbeatMutation = useHeartbeatComplianceReview();
  const [imageVersion, setImageVersion] = useState(0);
  const imagePath = reviewId
    ? `${complianceReviewsApi.imageUrl(reviewId)}${imageVersion > 0 ? `?v=${imageVersion}` : ""}`
    : null;
  const { url: imageUrl, loading: imageLoading, error: imageError, retry: imageRetry } =
    useObjectUrl(imagePath);

  const [redactDialogOpen, setRedactDialogOpen] = useState(false);
  const [redactZones, setRedactZones] = useState<RedactionZone[]>([]);
  const [originalImgSize, setOriginalImgSize] = useState<{ w: number; h: number } | null>(null);
  const [redactError, setRedactError] = useState<string | null>(null);
  const [isRenderingForRedact, setIsRenderingForRedact] = useState(false);
  const [redacted, setRedacted] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [rejectReason, setRejectReason] = useState("");
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setInterval>>();

  useEffect(() => {
    if (!reviewId || data?.lock?.is_current_admin !== true) return;
    heartbeatRef.current = setInterval(() => {
      heartbeatMutation.mutate(reviewId, {
        onError: () => { /* lock probably lost */ },
      });
    }, 4 * 60 * 1000);
    return () => { if (heartbeatRef.current) clearInterval(heartbeatRef.current); };
  }, [reviewId, data?.lock?.is_current_admin, heartbeatMutation]);

  const openRedactEditor = useCallback(() => {
    if (!imageUrl) return;
    const img = new Image();
    img.onload = () => {
      setOriginalImgSize({ w: img.naturalWidth, h: img.naturalHeight });
      setRedactDialogOpen(true);
    };
    img.onerror = () => {
      setRedactError("Failed to load the original image.");
    };
    img.src = imageUrl;
  }, [imageUrl]);

  const onRedactConfirm = useCallback(async () => {
    if (!imageUrl || !originalImgSize || redactZones.length === 0) return;
    setIsRenderingForRedact(true);
    setRedactError(null);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Failed to load image for redaction."));
        el.src = imageUrl;
      });
      const result = await redactToBlob(img, redactZones);
      if (!result) {
        setRedactError("Failed to render the redacted image.");
        setIsRenderingForRedact(false);
        return;
      }
      const file = new File(
        [result.blob],
        `prescription-redacted.${result.mime === "image/png" ? "png" : "jpg"}`,
        { type: result.mime },
      );
      redactMutation.mutate(
        { reviewId: reviewId!, image: file },
        {
          onSuccess: () => {
            setRedactDialogOpen(false);
            setRedacted(true);
            setRedactZones([]);
            setOriginalImgSize(null);
            setIsRenderingForRedact(false);
            setActionError(null);
            setImageVersion((v) => v + 1);
          },
          onError: (err) => {
            const he = toHttpError(err);
            setRedactError(he?.payload?.detail ?? "Failed to redact the image.");
            setIsRenderingForRedact(false);
          },
        },
      );
    } catch {
      setRedactError("An unexpected error occurred during redaction.");
      setIsRenderingForRedact(false);
    }
  }, [imageUrl, originalImgSize, redactZones, reviewId, redactMutation]);

  if (isLoading && !data) return (
    <div className="flex flex-col gap-6 p-6">
      <DetailSkeleton />
    </div>
  );

  if (isError || !data) {
    const httpError = error ? toHttpError(error) : null;
    const isLocked = httpError?.status === 423;
    return (
      <div className="flex flex-col gap-6 p-6">
        <PageHeader title="Compliance Review Detail" description={isLocked ? "This review is locked by another admin." : "Review not found."} />
        {isLocked ? (
          <Card>
            <CardContent className="p-6 text-center">
              <p className="text-sm text-muted-foreground">{httpError?.payload?.detail ?? "This review is locked by another admin."}</p>
              <Button variant="outline" className="mt-4" onClick={() => navigate("/admin/compliance-reviews")}>
                Back to list
              </Button>
            </CardContent>
          </Card>
        ) : (
          <ErrorState
            description={httpError?.status === 404 ? "This review was not found or is no longer pending." : "Could not load review detail."}
            requestId={httpError?.requestId}
            action={
              <button onClick={() => void refetch()} className="text-sm font-medium text-primary hover:underline">
                Try again
              </button>
            }
          />
        )}
      </div>
    );
  }

  const handleApprove = () => {
    setActionError(null);
    approveMutation.mutate(reviewId!, {
      onSuccess: () => navigate("/admin/compliance-reviews"),
      onError: (err) => {
        const he = toHttpError(err);
        setActionError(he?.payload?.detail ?? "Failed to approve review.");
      },
    });
  };

  const handleReject = () => {
    setActionError(null);
    rejectMutation.mutate(
      { reviewId: reviewId!, reason: rejectReason || undefined },
      {
        onSuccess: () => navigate("/admin/compliance-reviews"),
        onError: (err) => {
          const he = toHttpError(err);
          setActionError(he?.payload?.detail ?? "Failed to reject review.");
        },
      },
    );
  };

  const isLockedByOther = data?.lock?.is_current_admin === false;
  const cannotAct = isLockedByOther ||
    approveMutation.isPending ||
    rejectMutation.isPending;

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Compliance Review Detail"
        description={`Patient: ${data.patient_name} (${data.patient_phone})`}
      />

      {actionError ? (
        <Card className="border-destructive">
          <CardContent className="p-4">
            <p className="text-sm text-destructive">{actionError}</p>
          </CardContent>
        </Card>
      ) : null}

      {redacted ? (
        <Card className="border-success">
          <CardContent className="flex items-center gap-3 p-4">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
            <p className="text-sm text-success">
              Image redacted. You can now Approve or Reject.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-sm">
            <span>Prescription Image</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openRedactEditor}
              disabled={
                !data.lock.is_current_admin ||
                imageLoading ||
                !imageUrl ||
                redactMutation.isPending ||
                approveMutation.isPending ||
                rejectMutation.isPending
              }
            >
              {redactMutation.isPending ? "Redacting…" : redacted ? "Redact again" : "Redact image"}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {imageLoading ? (
            <div
              className="flex h-48 items-center justify-center rounded-lg border border-border bg-muted/30 text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
              Loading image…
            </div>
          ) : imageError || !imageUrl ? (
            <div
              role="alert"
              className="flex h-48 flex-col items-center justify-center gap-3 rounded-lg border border-danger/30 bg-danger/5 text-sm text-danger"
            >
              <AlertTriangle className="h-5 w-5" aria-hidden />
              <p className="text-center">
                {imageError?.httpStatus === 410
                  ? "This image was deleted after the retention window."
                  : imageError?.kind === "timeout"
                    ? "The image is taking too long to load."
                    : "We couldn't load the prescription image."}
              </p>
              {imageError?.httpStatus !== 410 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={imageRetry}
                  leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}
                >
                  Try again
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <img
                src={imageUrl}
                alt="Prescription"
                className="h-auto max-h-[500px] w-full object-contain"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Compliance report */}
      {data.compliance_report && Object.keys(data.compliance_report).length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">AI Compliance Report</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {data.compliance_provider ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">AI Provider</span>
                <span>{data.compliance_provider}</span>
              </div>
            ) : null}
            {data.compliance_checked_at ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Checked at</span>
                <span>{new Date(data.compliance_checked_at).toLocaleString()}</span>
              </div>
            ) : null}
            <div className="mt-2 flex flex-col gap-2">
              <span className="text-sm font-medium text-muted-foreground">Detected indicators</span>
              {Object.entries(data.compliance_report).map(([key, val]: [string, ComplianceIndicatorResult]) => (
                <div key={key} className="flex items-center justify-between rounded-md border px-3 py-2">
                  <span className="capitalize">{key.replace(/_/g, " ")}</span>
                  <div className="flex items-center gap-3">
                    <span className={`text-xs font-medium ${val.detected ? "text-destructive" : "text-success"}`}>
                      {val.detected ? "DETECTED" : "NOT DETECTED"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {(val.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Details */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Details</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Submitted</span>
            <span>{new Date(data.submitted_at).toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Expires</span>
            <span>{new Date(data.expires_at).toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Time remaining</span>
            <span>{Math.floor(data.seconds_remaining / 60)} minutes</span>
          </div>
          {data.description ? (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground">Description</span>
              <p className="text-sm">{data.description}</p>
            </div>
          ) : null}
          <div className="flex justify-between">
            <span className="text-muted-foreground">Lock status</span>
            <span>
              {data.lock.is_current_admin
                ? "You hold the lock"
                : data.lock.locked_by_name
                  ? `Locked by ${data.lock.locked_by_name}`
                  : "Not locked"}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Actions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Actions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={handleApprove}
              disabled={
                approveMutation.isPending ||
                !data.lock.is_current_admin
              }
            >
              {approveMutation.isPending ? "Approving…" : "Approve"}
            </Button>
            <Button
              variant="destructive"
              onClick={() => setShowRejectDialog(true)}
              disabled={
                rejectMutation.isPending ||
                !data.lock.is_current_admin
              }
            >
              {rejectMutation.isPending ? "Rejecting…" : "Reject"}
            </Button>
            <Button variant="outline" onClick={() => navigate("/admin/compliance-reviews")}>
              Back to list
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Reject confirmation dialog */}
      <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
        <DialogContent title="Reject Review" description="This will permanently delete the request and notify the patient.">
          <div className="flex flex-col gap-3 py-4">
            <Label htmlFor="reject-reason">Reason (optional, max 500 chars)</Label>
            <Textarea
              id="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value.slice(0, 500))}
              placeholder="Why is this being rejected?"
              rows={3}
            />
            <p className="text-xs text-muted-foreground">{rejectReason.length}/500</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRejectDialog(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleReject} disabled={rejectMutation.isPending}>
              {rejectMutation.isPending ? "Rejecting…" : "Confirm Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Redaction editor overlay */}
      <Dialog
        open={redactDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setRedactDialogOpen(false);
            setRedactError(null);
          }
        }}
      >
        <DialogContent
          title="Redact Image"
          description="Draw black boxes over the parts of the image you want to redact."
          className="max-w-3xl"
        >
          {originalImgSize && imageUrl ? (
            <div className="flex flex-col gap-4 overflow-y-auto py-4" style={{ maxHeight: "75vh" }}>
              <RedactionEditor
                imageUrl={imageUrl}
                imgW={originalImgSize.w}
                imgH={originalImgSize.h}
                zones={redactZones}
                onChange={setRedactZones}
                onConfirm={onRedactConfirm}
                onRetake={() => {
                  setRedactDialogOpen(false);
                  setRedactZones([]);
                  setRedactError(null);
                }}
                rendering={isRenderingForRedact}
              />
              {redactError ? (
                <p role="alert" className="text-sm text-destructive">
                  {redactError}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center" role="status">
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
