import { useCallback, useMemo, useState } from "react";
import { BellOff, Check, CheckCheck } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useNotifications, useMarkRead, useUnreadCount } from "@/hooks/useNotifications";
import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";
import { toast } from "sonner";

/** Admin notifications inbox (F5.8) — /admin/notifications */
export function AdminNotificationsPage() {
  const { t } = useI18n();
  const { data: countData } = useUnreadCount();
  const unreadCount = countData?.unread_count ?? 0;

  const { data: notifications, isLoading, isError } = useNotifications(100);
  const markRead = useMarkRead();

  const [readFilter, setReadFilter] = useState<"all" | "unread" | "read">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    if (!notifications) return [];
    if (readFilter === "unread") return notifications.filter((n) => !n.is_read);
    if (readFilter === "read") return notifications.filter((n) => n.is_read);
    return notifications;
  }, [notifications, readFilter]);

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    if (!filtered) return;
    setSelected(new Set(filtered.map((n) => n.id)));
  }, [filtered]);

  const bulkMarkRead = useCallback(async () => {
    const ids = Array.from(selected);
    if (ids.length === 0) {
      toast.info(t("admin.notifications.noneSelected"));
      return;
    }

    let done = 0;
    let failed = 0;
    const promises = ids.map((id) =>
      markRead
        .mutateAsync(id)
        .then(() => {
          done++;
        })
        .catch(() => {
          failed++;
        }),
    );
    await Promise.allSettled(promises);
    setSelected(new Set());

    if (failed === 0) {
      toast.success(t("admin.notifications.markedSummary", { done }));
    } else {
      toast.warning(t("admin.notifications.markedPartial", { done, failed }));
    }
  }, [selected, markRead, t]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.notifications.title")}
        description={t("admin.notifications.subtitle")}
        actions={
          unreadCount > 0 ? (
            <Badge tone="primary" variant="soft">
              {unreadCount} unread
            </Badge>
          ) : null
        }
      />

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1">
          {(["all", "unread", "read"] as const).map((filter) => (
            <Button
              key={filter}
              variant={readFilter === filter ? "primary" : "ghost"}
              size="sm"
              onClick={() => { setReadFilter(filter); setSelected(new Set()); }}
            >
              {t(`admin.notifications.filter${filter.charAt(0).toUpperCase() + filter.slice(1)}` as "admin.notifications.filterAll" | "admin.notifications.filterUnread" | "admin.notifications.filterRead")}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          {selected.size > 0 && (
            <>
              <span className="flex items-center text-xs text-muted-foreground">
                {selected.size} selected
              </span>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<CheckCheck className="h-4 w-4" aria-hidden />}
                onClick={() => void bulkMarkRead()}
                loading={markRead.isPending}
              >
                {t("admin.notifications.markSelected")}
              </Button>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={selectAll}>
            {t("admin.notifications.selectAll")}
          </Button>
        </div>
      </div>

      {/* Notification list */}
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
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={BellOff}
              title={t("admin.notifications.emptyTitle")}
              description={t("admin.notifications.emptyBody")}
              className="m-4"
            />
          ) : (
            <ul className="flex flex-col" aria-label="Notifications">
              {filtered.map((n) => {
                const isSelected = selected.has(n.id);
                return (
                  <li
                    key={n.id}
                    className={cn(
                      "flex items-start gap-3 border-b border-border/60 px-4 py-3 transition-colors last:border-b-0",
                      "hover:bg-muted/30",
                      !n.is_read && "bg-primary-50/30",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(n.id)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-input"
                      aria-label={`Select notification: ${n.title}`}
                    />
                    <div className="flex flex-1 flex-col gap-0.5">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {n.title}
                        </span>
                        {!n.is_read ? (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />
                        ) : null}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{n.message}</span>
                      <span className="text-[11px] text-muted-foreground/80">
                        {n.created_at ? formatRelative(n.created_at) : "\u2014"}
                      </span>
                    </div>
                    {!n.is_read ? (
                      <button
                        type="button"
                        onClick={() => markRead.mutate(n.id)}
                        className="mt-0.5 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label="Mark as read"
                      >
                        <Check className="h-4 w-4" aria-hidden />
                      </button>
                    ) : null}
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
