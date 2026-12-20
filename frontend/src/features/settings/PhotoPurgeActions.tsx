import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2, RefreshCw } from "lucide-react";

import { adminPhotosApi, keys } from "@/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { useI18n } from "@/i18n";

export function PhotoPurgeActions({ disabled }: { disabled?: boolean }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [stalePending, setStalePending] = useState(false);
  const [allPending, setAllPending] = useState(false);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.admin.photoPurgeImpact() }),
      queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() }),
      queryClient.invalidateQueries({ queryKey: keys.admin.operations.all, exact: false }),
      queryClient.invalidateQueries({ queryKey: keys.admin.photosPreview({ scope: "stale", offset: 0, limit: 100 }), exact: false }),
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
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={anyPending || disabled}
          leftIcon={<RefreshCw className="h-4 w-4" />}
          onClick={() => setStalePending(true)}
        >
          {t("admin.system.purgeStale")}
        </Button>

        <Button
          variant="danger"
          size="sm"
          disabled={anyPending || disabled}
          leftIcon={<Trash2 className="h-4 w-4" />}
          onClick={() => setAllPending(true)}
        >
          {t("admin.system.purgeAll")}
        </Button>
      </div>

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
    </>
  );
}
