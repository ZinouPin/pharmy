import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2, RefreshCw } from "lucide-react";

import { adminPhotosApi, keys } from "@/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useI18n } from "@/i18n";

export function PhotoPurgeCard() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [stalePending, setStalePending] = useState(false);
  const [allPending, setAllPending] = useState(false);

  const { data: impact, isLoading: impactLoading } = useQuery({
    queryKey: keys.admin.photoPurgeImpact(),
    queryFn: () => adminPhotosApi.purgeImpact(),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.admin.photoPurgeImpact() }),
      queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() }),
      queryClient.invalidateQueries({ queryKey: keys.admin.operations.all, exact: false }),
    ]);

  const staleMutation = useMutation({
    mutationFn: () => adminPhotosApi.purgeStale(),
    onSuccess: (data) => {
      toast.success(
        t("admin.system.purgeStaleSuccess", {
          count: data.deleted_prescription_images,
          duration: data.duration_seconds.toFixed(1),
        }),
      );
      void refresh();
    },
    onError: () => {
      toast.error(t("admin.system.purgeStaleError"));
    },
  });

  const allMutation = useMutation({
    mutationFn: () => adminPhotosApi.purgeAll("PURGE ALL"),
    onSuccess: (data) => {
      toast.success(
        t("admin.system.purgeAllSuccess", {
          count: data.deleted_prescription_images,
          duration: data.duration_seconds.toFixed(1),
        }),
      );
      void refresh();
    },
    onError: () => {
      toast.error(t("admin.system.purgeAllError"));
    },
  });

  const anyPending = staleMutation.isPending || allMutation.isPending;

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

        {/* Impact summary */}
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

        <div className="flex flex-wrap gap-2">
          {/* Purge stale */}
          <Button
            variant="outline"
            size="sm"
            disabled={anyPending || (impact != null && impact.total_files === 0)}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => setStalePending(true)}
          >
            {t("admin.system.purgeStale")}
          </Button>

          {/* Delete all */}
          <Button
            variant="danger"
            size="sm"
            disabled={anyPending || (impact != null && impact.total_files === 0)}
            leftIcon={<Trash2 className="h-4 w-4" />}
            onClick={() => setAllPending(true)}
          >
            {t("admin.system.purgeAll")}
          </Button>
        </div>

        {/* Stale confirm dialog */}
        <ConfirmDialog
          open={stalePending}
          onOpenChange={(o) => !o && setStalePending(false)}
          title={t("admin.system.purgeStaleConfirmTitle")}
          description={t("admin.system.purgeStaleConfirmBody")}
          confirmLabel={t("admin.system.purgeStale")}
          tone="danger"
          loading={staleMutation.isPending}
          onConfirm={async () => {
            setStalePending(false);
            await staleMutation.mutateAsync();
          }}
        />

        {/* All confirm dialog */}
        <ConfirmDialog
          open={allPending}
          onOpenChange={(o) => !o && setAllPending(false)}
          title={t("admin.system.purgeAllConfirmTitle")}
          description={t("admin.system.purgeAllConfirmBody")}
          confirmLabel={t("admin.system.purgeAll")}
          tone="danger"
          gatePhrase="PURGE ALL"
          loading={allMutation.isPending}
          onConfirm={async () => {
            setAllPending(false);
            await allMutation.mutateAsync();
          }}
        />
      </CardContent>
    </Card>
  );
}
