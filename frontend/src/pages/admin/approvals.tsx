import { useState } from "react";
import { Link } from "react-router-dom";
import { Building, CheckCircle2, Clock, FileText, MapPin, Phone, XCircle } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import {
  usePendingPharmacists,
  useApprovePharmacist,
  useRejectPharmacist,
} from "@/hooks/useAdmin";
import { useI18n } from "@/i18n";
import { formatRelative } from "@/lib/time";
import type { PendingPharmacist } from "@/types/domain";

/** Loading skeleton for the approvals list. */
function ApprovalsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i}>
          <CardContent className="flex flex-col gap-3 p-4">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-4 w-40" />
            <div className="flex gap-2">
              <Skeleton className="h-9 w-24" />
              <Skeleton className="h-9 w-24" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Single pharmacist approval card. */
function PharmacistCard({
  pharmacist,
  onApprove,
  onReject,
}: {
  pharmacist: PendingPharmacist;
  onApprove: (p: PendingPharmacist) => void;
  onReject: (p: PendingPharmacist) => void;
}) {
  const { t } = useI18n();

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Link
              to={`/admin/pharmacists/${pharmacist.user_id}`}
              className="text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
            >
              {pharmacist.name}
            </Link>
            <Badge tone="warning" variant="soft">Pending</Badge>
          </div>
          <div className="flex flex-col gap-0.5 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5" aria-hidden />
              {pharmacist.phone}
            </span>
            <span className="flex items-center gap-1.5">
              <Building className="h-3.5 w-3.5" aria-hidden />
              {pharmacist.pharmacy_name}
            </span>
            <span className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5" aria-hidden />
              {pharmacist.pharmacy_address}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              {formatRelative(pharmacist.created_at)}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            size="sm"
            asChild
          >
            <Link to={`/admin/pharmacists/${pharmacist.user_id}`}>
              <FileText className="h-4 w-4" aria-hidden />
              {t("admin.approvals.viewDocument")}
            </Link>
          </Button>
          <Button
            variant="success"
            size="sm"
            leftIcon={<CheckCircle2 className="h-4 w-4" aria-hidden />}
            onClick={() => onApprove(pharmacist)}
          >
            {t("admin.approvals.approve")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            leftIcon={<XCircle className="h-4 w-4" aria-hidden />}
            onClick={() => onReject(pharmacist)}
          >
            {t("admin.approvals.reject")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Admin pharmacist approval queue (F5.2). */
export function AdminApprovalsPage() {
  const { t } = useI18n();
  const { data: pharmacists, isLoading, isError, refetch } = usePendingPharmacists();
  const approve = useApprovePharmacist();
  const reject = useRejectPharmacist();

  const [pendingAction, setPendingAction] = useState<{
    type: "approve" | "reject";
    pharmacist: PendingPharmacist;
  } | null>(null);

  const handleApprove = (p: PendingPharmacist) => setPendingAction({ type: "approve", pharmacist: p });
  const handleReject = (p: PendingPharmacist) => setPendingAction({ type: "reject", pharmacist: p });

  const confirmAction = () => {
    if (!pendingAction) return;
    const { type, pharmacist } = pendingAction;
    const fn = type === "approve" ? approve.mutateAsync : reject.mutateAsync;
    void fn(pharmacist.user_id).then(() => setPendingAction(null));
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.approvals.title")}
        description={t("admin.approvals.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      {isLoading && !pharmacists ? (
        <ApprovalsSkeleton />
      ) : isError ? (
        <ErrorState
          description="We couldn't load the approval queue."
          action={
            <button
              onClick={() => void refetch()}
              className="text-sm font-medium text-primary hover:underline"
            >
              Try again
            </button>
          }
        />
      ) : !pharmacists || pharmacists.length === 0 ? (
        <EmptyState
          title={t("admin.approvals.emptyTitle")}
          description={t("admin.approvals.emptyBody")}
          icon={CheckCircle2}
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Pending pharmacist applications">
          {pharmacists.map((p) => (
            <li key={p.user_id}>
              <PharmacistCard
                pharmacist={p}
                onApprove={handleApprove}
                onReject={handleReject}
              />
            </li>
          ))}
        </ul>
      )}

      {/* Approve confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "approve"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.approvals.approveConfirmTitle")}
        description={t("admin.approvals.approveConfirmBody")}
        confirmLabel={t("admin.approvals.approve")}
        tone="success"
        loading={approve.isPending}
        onConfirm={confirmAction}
      />

      {/* Reject confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "reject"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.approvals.rejectConfirmTitle")}
        description={t("admin.approvals.rejectConfirmBody")}
        confirmLabel={t("admin.approvals.reject")}
        tone="danger"
        loading={reject.isPending}
        onConfirm={confirmAction}
      />
    </div>
  );
}
