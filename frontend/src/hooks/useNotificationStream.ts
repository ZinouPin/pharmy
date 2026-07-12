/**
 * Notification stream — bridges the backend SSE channel to React Query.
 *
 * Security note (F7):
 *   The token is sent in the ``Authorization`` header, NOT the URL query
 *   string. The previous ``EventSource``-based implementation had to put it
 *   in the URL because EventSource cannot set headers, which leaked the
 *   bearer token to reverse-proxy / APM access logs. ``openSseStream``
 *   uses ``fetch`` + ``ReadableStream`` so the header stays where it
 *   belongs.
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { keys } from "@/api";
import { tokenStore } from "@/auth/tokenStore";
import { sessionExpiry } from "@/auth/sessionExpiry";
import { useAuth } from "@/auth";
import { openSseStream, type SseClientHandle } from "@/lib/sseClient";
import { playNotificationSound } from "@/lib/sound";
import type { NotificationRead } from "@/types/domain";

interface SseNotificationPayload {
  id: string;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string | null;
}

interface SseEvent {
  type: string;
  payload: SseNotificationPayload;
}

function invalidateRelatedQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  role: string | undefined,
) {
  // Only invalidate non-notification queries. The notification list
  // and count are updated via setQueryData to avoid race conditions
  // where a background refetch returns stale data before the server
  // transaction commits.
  if (role === "patient") {
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.patient() });
    void queryClient.invalidateQueries({ queryKey: keys.requests.all });
  } else if (role === "pharmacist") {
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.pharmacist() });
    void queryClient.invalidateQueries({ queryKey: keys.requests.all });
    void queryClient.invalidateQueries({
      queryKey: keys.responses.pharmacistHistory(),
    });
    void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
  }
}

function handleNotification(
  queryClient: ReturnType<typeof useQueryClient>,
  role: string | undefined,
  payload: SseNotificationPayload,
): void {
  // 1. Increment unread count in place.
  const prevCount = queryClient.getQueryData<{ unread_count: number }>(
    keys.notifications.unreadCount(),
  );
  if (prevCount && typeof prevCount.unread_count === "number") {
    queryClient.setQueryData(keys.notifications.unreadCount(), {
      unread_count: prevCount.unread_count + 1,
    });
  } else {
    queryClient.setQueryData(keys.notifications.unreadCount(), {
      unread_count: 1,
    });
  }

  // 2. Prepend the new notification into every LIST-shaped cache page
  //    so the bell dropdown shows the item immediately.
  const listEntries = queryClient.getQueriesData<NotificationRead[]>({
    queryKey: keys.notifications.all,
  });
  const incoming: NotificationRead = {
    id: payload.id,
    type: payload.type,
    title: payload.title,
    message: payload.message,
    is_read: payload.is_read ?? false,
    created_at: payload.created_at,
  };
  for (const [key, data] of listEntries) {
    if (!Array.isArray(data)) continue;
    queryClient.setQueryData<NotificationRead[]>(key, [incoming, ...data]);
  }

  // 3. Toast + sound
  toast.success(payload.title, { description: payload.message });
  playNotificationSound();

  // 4. Invalidate related non-notification caches.
  //    DO NOT invalidate the notification list itself here,
  //    as that could trigger a background refetch that returns
  //    stale data before the DB transaction commits.
  invalidateRelatedQueries(queryClient, role);
}

function parseEventData(data: string): SseEvent | null {
  try {
    const parsed = JSON.parse(data) as SseEvent;
    if (!parsed || typeof parsed.type !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function useNotificationStream(): void {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const handleRef = useRef<SseClientHandle | null>(null);

  // Connect / reconnect whenever the user identity changes.
  useEffect(() => {
    const token = tokenStore.get();
    if (!token || !user) {
      return;
    }

    const apiBase = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/+$/, "");
    const url = `${apiBase}/notifications/stream`;
    const handle = openSseStream(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    handleRef.current = handle;

    handle.addEventListener("connected", () => {
      // Channel is live.
    });

    // F7.1 — the server emits this named event right before it closes the
    // stream because auth failed mid-connection (suspend / logout-all /
    // deletion). We clear the session and open the existing session-expired
    // dialog preserving the current route.
    handle.addEventListener("auth_expired", () => {
      const returnTo = window.location.pathname + window.location.search;
      tokenStore.clear();
      sessionExpiry.trigger(returnTo);
      handle.close();
    });

    handle.addEventListener("notification", (raw) => {
      const ev = parseEventData(raw.data);
      if (!ev || ev.type !== "notification" || !ev.payload) return;
      handleNotification(queryClient, user.role, ev.payload);
    });

    // Swallow stream errors so an unhandled rejection doesn't crash the
    // page. The browser's EventSource used to log via `onerror`; the
    // fetch-based equivalent is the `done` promise rejecting.
    handle.done.catch(() => {
      // eslint-disable-next-line no-console
      console.debug("[sse] connection error, will not auto-reconnect");
    });

    return () => {
      handle.close();
      handleRef.current = null;
    };
  }, [user, queryClient]);

  // Close the active stream the moment the token is cleared (e.g. logout).
  // Without this the post-logout fetch would still be running with the now-
  // invalid token, and a re-login would race the closure.
  useEffect(() => {
    return tokenStore.subscribe((newToken) => {
      if (!newToken) {
        handleRef.current?.close();
        handleRef.current = null;
      }
    });
  }, []);
}
