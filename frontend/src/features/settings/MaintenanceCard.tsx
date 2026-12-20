import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ToggleLeft, ToggleRight } from "lucide-react";

import { adminApi, keys } from "@/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { LoadingSpinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

/**
 * Maintenance-mode card (F2.9 admin). Reads current status from
 * /admin/maintenance/status and toggles via enable/disable, with a confirm
 * dialog for the disruptive enable action. Backend fully supports this (no
 * read-only fallback needed).
 */
export function MaintenanceCard() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<"enable" | "disable" | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: keys.admin.maintenance(),
    queryFn: () => adminApi.maintenanceStatus(),
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.admin.maintenance() }),
      queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() }),
    ]);

  const mutation = useMutation({
    mutationFn: (action: "enable" | "disable") =>
      action === "enable" ? adminApi.enableMaintenance() : adminApi.disableMaintenance(),
    onSuccess: (_data, action) => {
      toast.success(action === "enable" ? t("admin.settings.enable") : t("admin.settings.disable"));
      void refresh();
    },
    onError: () => {
      toast.error(t("errors.generic"));
    },
  });

  const enabled = data?.enabled ?? false;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{t("admin.settings.maintenanceTitle")}</CardTitle>
          {isLoading ? <LoadingSpinner size="sm" /> : (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                enabled ? "bg-danger/10 text-danger" : "bg-success/10 text-success",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", enabled ? "bg-danger" : "bg-success")} />
              {enabled ? "On" : "Off"}
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {enabled ? t("admin.settings.maintenanceOn") : t("admin.settings.maintenanceOff")}
        </p>
        <div className="flex gap-2">
          <Button
            variant={enabled ? "outline" : "danger"}
            size="sm"
            disabled={isLoading || enabled || mutation.isPending}
            leftIcon={<ToggleRight className="h-4 w-4" />}
            onClick={() => setPending("enable")}
          >
            {t("admin.settings.enable")}
          </Button>
          <Button
            variant={enabled ? "success" : "outline"}
            size="sm"
            disabled={isLoading || !enabled || mutation.isPending}
            leftIcon={<ToggleLeft className="h-4 w-4" />}
            onClick={() => setPending("disable")}
          >
            {t("admin.settings.disable")}
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={pending === "enable"}
        onOpenChange={(o) => !o && setPending(null)}
        title={t("admin.settings.maintenanceTitle")}
        description={t("admin.settings.enableConfirm")}
        confirmLabel={t("admin.settings.enable")}
        tone="danger"
        loading={mutation.isPending && pending === "enable"}
        onConfirm={async () => {
          setPending(null);
          await mutation.mutateAsync("enable");
        }}
      />
      <ConfirmDialog
        open={pending === "disable"}
        onOpenChange={(o) => !o && setPending(null)}
        title={t("admin.settings.maintenanceTitle")}
        description={t("admin.settings.disableConfirm")}
        confirmLabel={t("admin.settings.disable")}
        tone="primary"
        loading={mutation.isPending && pending === "disable"}
        onConfirm={async () => {
          setPending(null);
          await mutation.mutateAsync("disable");
        }}
      />
    </Card>
  );
}
