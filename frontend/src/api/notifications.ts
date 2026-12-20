/** Notifications API (F1.4). Mirrors /notifications/*. */
import { http } from "@/api/client";
import type {
  MarkAllReadResult,
  NotificationRead,
  UnreadCount,
} from "@/types/domain";

export const notificationsApi = {
  /** GET /notifications — newest first, paginated. */
  list(limit = 100, offset = 0): Promise<NotificationRead[]> {
    return http<NotificationRead[]>({
      method: "GET",
      url: "/notifications",
      params: { limit, offset },
    });
  },

  /** GET /notifications/unread-count. */
  unreadCount(): Promise<UnreadCount> {
    return http<UnreadCount>({ method: "GET", url: "/notifications/unread-count" });
  },

  /** POST /notifications/{notification_id}/read — owner only. */
  markRead(notificationId: string): Promise<NotificationRead> {
    return http<NotificationRead>({
      method: "POST",
      url: `/notifications/${notificationId}/read`,
    });
  },

  /** POST /notifications/read-all — bulk flip every unread to read. */
  markAllRead(): Promise<MarkAllReadResult> {
    return http<MarkAllReadResult>({
      method: "POST",
      url: "/notifications/read-all",
    });
  },
} as const;
