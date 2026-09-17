import { Power } from "lucide-react";

import { useAuth } from "@/auth";
import { useOpenStatus, useUpdateOpenStatus } from "@/hooks/useOpenStatus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

/**
 * Pharmacist manual open/closed toggle (Open Services).
 *
 * The flag is only half of the effective status: the pharmacy reads
 * OPEN to patients while this is ON *and* the app is connected
 * (presence heartbeat). Turning it OFF hides the pharmacy immediately
 * even with the app open. Rendered on the pharmacist profile page.
 */
export function OpenStatusCard() {
  const { role, status } = useAuth();
  const { t } = useI18n();
  const openQuery = useOpenStatus(role, status);
  const update = useUpdateOpenStatus();

  const isOpen = openQuery.data?.is_open ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Power className="h-4 w-4 text-primary" aria-hidden />
          {t("openServices.statusTitle")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {openQuery.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : openQuery.isError ? (
          <p className="text-sm text-danger">{t("openServices.statusLoadError")}</p>
        ) : (
          <>
            <div
              role="radiogroup"
              aria-label={t("openServices.statusTitle")}
              className="grid grid-cols-2 gap-2"
            >
              {(
                [
                  { value: true, label: t("openServices.open") },
                  { value: false, label: t("openServices.closed") },
                ] as const
              ).map((o) => {
                const selected = isOpen === o.value;
                return (
                  <button
                    key={String(o.value)}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={update.isPending}
                    onClick={() => {
                      if (isOpen !== o.value) update.mutate(o.value);
                    }}
                    className={cn(
                      "rounded-input border px-4 py-2.5 text-sm font-medium transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      "disabled:opacity-50",
                      selected
                        ? o.value
                          ? "border-success bg-success/10 text-success"
                          : "border-border bg-muted text-muted-foreground"
                        : "border-border bg-card text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground",
                    )}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">{t("openServices.statusHint")}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
