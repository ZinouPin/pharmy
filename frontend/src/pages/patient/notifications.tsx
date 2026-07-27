import { useNavigate } from "react-router-dom";
import { BellOff } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useAuth } from "@/auth";
import { useMarkRead, useNotifications } from "@/hooks/useNotifications";
import { notificationTarget, notificationDisplay } from "@/lib/notifications";
import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/cn";
import type { NotificationRead } from "@/types/domain";
import { useI18n } from "@/i18n";
import { useRef } from "react";

export function PatientNotificationsPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { role } = useAuth();
  const { data: notifications, isLoading, isError } = useNotifications(100);
  const markRead = useMarkRead();
  const pendingRef = useRef<Set<string>>(new Set());

  const handleOpen = (n: NotificationRead) => {
    if (!n.is_read && !pendingRef.current.has(n.id)) {
      pendingRef.current.add(n.id);
      markRead.mutate(n.id);
    }
    const target = role ? notificationTarget(n.type, n.message, role) : null;
    if (target) navigate(target);
  };

  const handleHover = (id: string, isRead: boolean) => {
    if (isRead || pendingRef.current.has(id)) return;
    pendingRef.current.add(id);
    markRead.mutate(id);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("patient.notifications.title")}
        description={t("patient.notifications.markAllHint")}
      />

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center py-10">
              <LoadingSpinner size="md" />
            </div>
          ) : isError ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              Couldn&apos;t load notifications. Please try again.
            </div>
          ) : !notifications || notifications.length === 0 ? (
            <EmptyState
              icon={BellOff}
              title={t("patient.notifications.empty")}
              description={t("patient.notifications.emptyBody")}
              className="m-4"
            />
          ) : (
            <ul className="flex flex-col">
              {notifications.map((n) => {
                const target = role
                  ? notificationTarget(n.type, n.message, role)
                  : null;
                const interactive = Boolean(target);
                const display = role ? notificationDisplay(t, n.type, n.message, role) : { title: n.title, message: n.message };
                const body = (
                  <>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">
                        {display.title}
                      </span>
                      {!n.is_read && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-primary"
                          aria-hidden
                        />
                      )}
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {display.message}
                    </span>
                    <span className="text-[11px] text-muted-foreground/80">
                      {n.created_at ? formatRelative(n.created_at) : "\u2014"}
                    </span>
                  </>
                );
                return (
                  <li
                    key={n.id}
                    className="border-b border-border/60 last:border-b-0"
                  >
                    {interactive ? (
                      <button
                        type="button"
                        onClick={() => handleOpen(n)}
                        onPointerEnter={() => handleHover(n.id, n.is_read)}
                        className={cn(
                          "flex w-full flex-col gap-0.5 px-4 py-3 text-left transition-colors",
                          "hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                          !n.is_read && "bg-primary-50/30",
                        )}
                      >
                        {body}
                      </button>
                    ) : (
                      <div
                        onPointerEnter={() => handleHover(n.id, n.is_read)}
                        className={cn(
                          "flex w-full flex-col gap-0.5 px-4 py-3",
                          !n.is_read && "bg-primary-50/30",
                        )}
                      >
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
