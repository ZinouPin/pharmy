import { useCallback, useRef } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Bell, BellOff, Check, CheckCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { notificationTarget, notificationDisplay } from "@/lib/notifications";
import { useAuth } from "@/auth";
import { useMarkRead, useMarkAllRead, useNotifications, useUnreadCount } from "@/hooks/useNotifications";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useI18n } from "@/i18n";
import type { NotificationRead } from "@/types/domain";

export function NotificationBell() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { role } = useAuth();

  const { data: unreadData } = useUnreadCount();
  const unread = unreadData?.unread_count ?? 0;
  const { data: notifications, isLoading } = useNotifications(15);
  const markRead = useMarkRead();
  const markAllRead = useMarkAllRead();

  // Track which IDs are already in-flight so we don't fire duplicate mutations
  const pendingRef = useRef<Set<string>>(new Set());

  const handleMarkOne = useCallback(
    (id: string, isRead: boolean) => {
      if (isRead || pendingRef.current.has(id)) return;
      pendingRef.current.add(id);
      // Clear the in-flight marker when the mutation settles so a failed
      // mark-read (network error) can be retried. Without this, a permanently
      // pending id would block the hover/click handler from ever re-firing.
      markRead.mutate(id, {
        onSettled: () => {
          pendingRef.current.delete(id);
        },
      });
    },
    [markRead]
  );

  const handleClick = (n: NotificationRead) => {
    handleMarkOne(n.id, n.is_read);
    const target = role ? notificationTarget(n.type, n.message, role) : null;
    if (target) navigate(target);
  };

  const handleMarkAll = () => {
    if (unread === 0 || markAllRead.isPending) return;
    markAllRead.mutate(undefined, {
      onError: (err) => toast.error(err.message),
    });
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? t("notifications.unreadAria", { count: unread }) : t("notifications.noneAria")}
          className="relative inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Bell className="h-5 w-5" aria-hidden />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-danger-foreground" aria-hidden>
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-dropdown w-[min(22rem,90vw)] overflow-hidden rounded-card border border-border bg-card p-0 shadow-lg data-[state=open]:animate-fade-in"
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-sm font-semibold text-foreground">{t("notifications.title")}</span>
            {unread > 0 && (
              <button
                type="button"
                onClick={handleMarkAll}
                disabled={markAllRead.isPending}
                aria-label={t("notifications.markAllRead")}
                className="inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger transition-colors hover:bg-danger/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                <CheckCheck className="h-3 w-3" aria-hidden />
                <span>{t("notifications.markAllRead")}</span>
              </button>
            )}
          </div>

          <div className="max-h-[60vh] overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <LoadingSpinner size="sm" />
              </div>
            ) : !notifications || notifications.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
                <BellOff className="h-6 w-6" aria-hidden />
                <span>{t("notifications.empty")}</span>
              </div>
            ) : (
              <ul className="flex flex-col">
                {notifications.map((n) => {
                  const display = role ? notificationDisplay(t, n.type, n.message, role) : { title: n.title, message: n.message };
                  return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => handleClick(n)}
                      onPointerEnter={() => handleMarkOne(n.id, n.is_read)}
                      className={cn(
                        "flex w-full items-start gap-2 border-b border-border/60 px-3 py-2.5 text-left transition-colors last:border-b-0",
                        "hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                        !n.is_read && "bg-primary-50/40",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "mt-1 h-2 w-2 shrink-0 rounded-full",
                          n.is_read ? "bg-transparent" : "bg-primary",
                        )}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-foreground">{display.title}</span>
                          {!n.is_read && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={t("notifications.markRead")} />
                          )}
                        </span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">{display.message}</span>
                        <span className="text-[11px] text-muted-foreground/80">{n.created_at ? formatRelative(n.created_at) : "\u2014"}</span>
                      </span>
                    </button>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
