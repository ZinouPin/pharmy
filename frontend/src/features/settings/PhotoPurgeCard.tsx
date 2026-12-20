import { useQuery } from "@tanstack/react-query";

import { adminPhotosApi, keys } from "@/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useI18n } from "@/i18n";
import { PhotoPurgeActions } from "@/features/settings/PhotoPurgeActions";

export function PhotoPurgeCard() {
  const { t } = useI18n();

  const { data: impact, isLoading: impactLoading } = useQuery({
    queryKey: keys.admin.photoPurgeImpact(),
    queryFn: () => adminPhotosApi.purgeImpact(),
  });

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{t("admin.system.photoPurgeTitle")}</CardTitle>
          {impactLoading ? <LoadingSpinner size="sm" /> : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {t("admin.system.photoPurgeDescription")}
        </p>

        <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          {impactLoading ? (
            t("admin.system.purgeImpactFetching")
          ) : impact && impact.total_files === 0 ? (
            t("admin.system.purgeImpactEmpty")
          ) : impact ? (
            <span className="flex gap-4">
              <span>{t("admin.system.purgeImpactTotal", { count: impact.total_files })}</span>
              <span>{t("admin.system.purgeImpactStale", { count: impact.stale_files })}</span>
            </span>
          ) : null}
        </div>

        <PhotoPurgeActions disabled={impact != null && impact.total_files === 0} />
      </CardContent>
    </Card>
  );
}
