import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Clock,
  FileText,
  Phone,
  Shield,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useObjectUrl } from "@/hooks/useObjectUrl";
import { useAdminUserDetail } from "@/hooks/useAdmin";
import { adminApi } from "@/api";
import { useI18n } from "@/i18n";
import { formatDateTime } from "@/lib/time";
import { USER_ROLE_LABEL_KEY, USER_STATUS_META } from "@/lib/domain";

/** Pharmacist detail page (F5.3) — /admin/pharmacists/:id */
export function AdminPharmacistDetailPage() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();

  const { data, isLoading, isError } = useAdminUserDetail(id ?? "");
  const docPath = id ? adminApi.pharmacistDocumentUrl(id) : null;
  const doc = useObjectUrl(docPath);

  if (isLoading && !data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("admin.pharmacistDetail.title")} />
        <Skeleton className="h-40 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={t("admin.pharmacistDetail.title")} />
        <ErrorState
          description={t("admin.pharmacistDetail.notFound")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/approvals">
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
                {t("admin.pharmacistDetail.back")}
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
        title={t("admin.pharmacistDetail.title")}
        back={
          <Button asChild variant="ghost" size="sm">
            <Link to="/admin/approvals">
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
              {t("admin.pharmacistDetail.back")}
            </Link>
          </Button>
        }
      />

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.pharmacistDetail.profile")}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <InfoRow icon={Phone} label={t("admin.pharmacistDetail.phone")} value={data.phone} />
          <InfoRow icon={Shield} label={t("admin.userDetail.role")} value={t(USER_ROLE_LABEL_KEY[data.role])} />
          <InfoRow
            icon={Clock}
            label={t("admin.pharmacistDetail.status")}
            value={
              <Badge tone={statusMeta.tone} variant="soft">
                {t(statusMeta.labelKey)}
              </Badge>
            }
          />
          <InfoRow icon={Calendar} label={t("admin.pharmacistDetail.registered")} value={formatDateTime(data.created_at)} />
        </CardContent>
      </Card>

      {/* Document / Proof */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" aria-hidden />
            {t("admin.pharmacistDetail.license")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {doc.loading ? (
            <Skeleton className="h-48 w-full rounded" />
          ) : doc.error ? (
            <EmptyState
              title="Could not load document"
              description={doc.error.message}
              icon={FileText}
            />
          ) : doc.url ? (
            <div className="overflow-hidden rounded-lg border border-border">
              <img
                src={doc.url}
                alt="License / proof document"
                className="max-h-[500px] w-full object-contain bg-muted"
              />
            </div>
          ) : (
            <EmptyState
              title="No document uploaded"
              description="This pharmacist has not uploaded a proof document."
              icon={FileText}
            />
          )}
        </CardContent>
      </Card>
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
