import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Clock,
  Eye,
  Phone,
  Scroll,
  Shield,
  ShieldOff,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import {
  useAdminUserDetail,
  useSuspendUser,
  useReactivateUser,
  useDeleteUser,
} from "@/hooks/useAdmin";
import { useAuth } from "@/auth";
import { useI18n } from "@/i18n";
import { formatDateTime } from "@/lib/time";
import { USER_ROLE_LABEL_KEY, USER_STATUS_META } from "@/lib/domain";
import { useState, useCallback } from "react";

/** User detail page (F5.5) — /admin/users/:id */
export function AdminUserDetailPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const { user: currentUser } = useAuth();

  const { data, isLoading, isError } = useAdminUserDetail(id ?? "");
  const suspend = useSuspendUser();
  const reactivate = useReactivateUser();
  const deleteUser = useDeleteUser();

  const [pendingAction, setPendingAction] = useState<
    "suspend" | "reactivate" | "delete" | null
  >(null);

  const canSuspend = currentUser?.id !== id;
  const canDelete = !!data && currentUser?.id !== data.id && data.role !== "admin";

  const handleSuspend = useCallback(() => setPendingAction("suspend"), []);
  const handleReactivate = useCallback(() => setPendingAction("reactivate"), []);
  const handleDelete = useCallback(() => setPendingAction("delete"), []);

  const confirmAction = () => {
    if (!pendingAction || !id) return;
    if (pendingAction === "delete") {
      void deleteUser.mutateAsync(id).then(() => {
        setPendingAction(null);
        navigate("/admin/users");
      });
      return;
    }
    const fn = pendingAction === "suspend" ? suspend.mutateAsync : reactivate.mutateAsync;
    void fn(id).then(() => setPendingAction(null));
  };

  if (isLoading && !data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("admin.userDetail.title")} />
        <Skeleton className="h-40 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("admin.userDetail.title")} />
        <ErrorState
          description={t("admin.userDetail.notFound")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/users">
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
                {t("admin.userDetail.back")}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const statusMeta = USER_STATUS_META[data.status] ?? { labelKey: "admin.users.unknown", tone: "neutral" as const };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.userDetail.title")}
        back={
          <Button asChild variant="ghost" size="sm">
            <Link to="/admin/users">
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
              {t("admin.userDetail.back")}
            </Link>
          </Button>
        }
        actions={
          <div className="flex gap-2">
            {(data.status === "active" || data.status === "approved") && (
              <Button
                variant="danger"
                size="sm"
                disabled={!canSuspend || suspend.isPending}
                onClick={handleSuspend}
                leftIcon={<ShieldOff className="h-4 w-4" aria-hidden />}
                title={!canSuspend ? t("admin.users.selfSuspend") : undefined}
              >
                {t("admin.users.suspend")}
              </Button>
            )}
            {data.status === "suspended" && (
              <Button
                variant="success"
                size="sm"
                disabled={reactivate.isPending}
                onClick={handleReactivate}
                leftIcon={<ShieldCheck className="h-4 w-4" aria-hidden />}
              >
                {t("admin.users.reactivate")}
              </Button>
            )}
            {canDelete ? (
              <Button
                variant="danger"
                size="sm"
                disabled={deleteUser.isPending}
                onClick={handleDelete}
                leftIcon={<Trash2 className="h-4 w-4" aria-hidden />}
              >
                {t("admin.users.delete")}
              </Button>
            ) : null}
            <Button
              asChild
              variant="outline"
              size="sm"
              onClick={() => navigate("/admin/audit")}
            >
              <Link to="/admin/audit">
                <Scroll className="mr-1 h-4 w-4" aria-hidden />
                {t("admin.userDetail.viewHistory")}
              </Link>
            </Button>
          </div>
        }
      />

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <User className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.userDetail.profile")}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <InfoRow icon={User} label={t("admin.userDetail.name")} value={data.name} />
          <InfoRow icon={Phone} label={t("admin.userDetail.phone")} value={data.phone} />
          <InfoRow icon={Shield} label={t("admin.userDetail.role")} value={t(USER_ROLE_LABEL_KEY[data.role])} />
          <InfoRow
            icon={Clock}
            label={t("admin.userDetail.status")}
            value={
              <Badge tone={statusMeta.tone} variant="soft">
                {t(statusMeta.labelKey)}
              </Badge>
            }
          />
          <InfoRow icon={Calendar} label={t("admin.userDetail.registered")} value={formatDateTime(data.created_at)} />
        </CardContent>
      </Card>

      {/* Activity summary */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.userDetail.activity")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t("admin.userDetail.noDetail")}</p>
          <div className="mt-4">
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/audit">
                <Scroll className="mr-1 h-4 w-4" aria-hidden />
                {t("admin.userDetail.viewHistory")}
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Suspend confirmation */}
      <ConfirmDialog
        open={pendingAction === "suspend"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.suspendConfirmTitle")}
        description={t("admin.users.suspendConfirmBody")}
        confirmLabel={t("admin.users.suspend")}
        tone="danger"
        loading={suspend.isPending}
        onConfirm={confirmAction}
      />

      {/* Reactivate confirmation */}
      <ConfirmDialog
        open={pendingAction === "reactivate"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.reactivateConfirmTitle")}
        description={t("admin.users.reactivateConfirmBody")}
        confirmLabel={t("admin.users.reactivate")}
        tone="success"
        loading={reactivate.isPending}
        onConfirm={confirmAction}
      />

      {/* Delete confirmation */}
      <ConfirmDialog
        open={pendingAction === "delete"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.deleteConfirmTitle")}
        description={t("admin.users.deleteConfirmBody")}
        confirmLabel={t("admin.users.delete")}
        tone="danger"
        loading={deleteUser.isPending}
        onConfirm={confirmAction}
      />
    </div>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium text-foreground">{value}</span>
    </div>
  );
}
