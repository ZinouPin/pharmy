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
import { showDesktopNotification } from "@/lib/notificationsDesktop";
import { notificationTarget } from "@/lib/notifications";
import { playNotificationSound } from "@/lib/sound";
import type { NotificationRead, UserRole } from "@/types/domain";

interface SseNotificationPayload {
  id: string;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string | null;
  /** Entity targeting (e.g. { request_id }) — present on request-lifecycle events. */
  data?: { request_id?: string } | null;
}

/** UUID-shaped guard for a server-sent request id (defence in depth —
 *  a malformed id would just 404 a refetch, but we skip it outright). */
function asRequestId(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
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
  //
  // NOTE: `keys.requests.all` is a PREFIX (= ["requests"]) that is
  // expected to cascade to every `["requests", *]` query active in the
  // cache (mine, history, detail, responses, feed, search, ...).
  // React Query v5 defaults to `exact: true`, which would match NO
  // query (no query is registered under the literal key ["requests"]).
  // We MUST pass `exact: false` here or the SSE notification path
  // silently no-ops and the 15s polling safety net is the only thing
  // refreshing the patient's list/detail. Mirrors the bus receiver
  // fix in `@/lib/crossTab`.
  if (role === "patient") {
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.patient() });
    void queryClient.invalidateQueries({
      queryKey: keys.requests.all,
      exact: false,
    });
  } else if (role === "pharmacist") {
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.pharmacist() });
    void queryClient.invalidateQueries({
      queryKey: keys.requests.all,
      exact: false,
    });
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

  // 3. Toast + sound + OS-level notification
  toast.success(payload.title, { description: payload.message });
  playNotificationSound();
  const safeRole: UserRole =
    role === "pharmacist" || role === "admin" ? role : "patient";
  showDesktopNotification(
    {
      id: payload.id,
      type: payload.type,
      title: payload.title,
      message: payload.message,
    },
    notificationTarget(payload.type, payload.message, safeRole),
  );
  // Signal the permission soft-prompt bridge (it decides by permission state
  // whether any UI is warranted — no-op when granted/denied/unsupported).
  window.dispatchEvent(new CustomEvent("pharmy:notification-received"));

  // 4. Synchronize the request caches.
  //    When the frame targets a request (data.request_id), invalidate
  //    EXACTLY that request's queries — never the whole request cache,
  //    so an event for request A never refetches request B. The backend
  //    commits before notifying, so these refetches read durable rows.
  //    Frames without a request id keep the existing prefix fallback.
  //    DO NOT invalidate the notification list itself here,
  //    as that could trigger a background refetch that returns
  //    stale data before the DB transaction commits.
  const requestId = asRequestId(payload.data?.request_id);
  if (requestId) {
    invalidateRequestCaches(queryClient, role, requestId);
  } else {
    invalidateRelatedQueries(queryClient, role);
  }
}

/**
 * Targeted invalidation for one request id (exact keys only).
 * Idempotent by construction: invalidation just marks stale, and the
 * refetch reads server truth — duplicate frames collapse, and other
 * requests' caches are never touched.
 */
function invalidateRequestCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  role: string | undefined,
  requestId: string,
): void {
  if (role === "patient") {
    void queryClient.invalidateQueries({ queryKey: keys.requests.detail(requestId) });
    void queryClient.invalidateQueries({ queryKey: keys.requests.responses(requestId) });
    // Lists carry per-request counts/badges derived from the same data.
    void queryClient.invalidateQueries({ queryKey: keys.requests.mine() });
    void queryClient.invalidateQueries({ queryKey: keys.requests.history("patient") });
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.patient() });
  } else if (role === "pharmacist") {
    void queryClient.invalidateQueries({
      queryKey: keys.requests.pharmacistDetail(requestId),
    });
    void queryClient.invalidateQueries({
      queryKey: keys.responses.pharmacistHistory(),
    });
    void queryClient.invalidateQueries({ queryKey: keys.analytics.pharmacist() });
    void queryClient.invalidateQueries({ queryKey: keys.dashboard.pharmacist() });
  }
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
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);
  const attemptRef = useRef(0);
  const hadConnectedRef = useRef(false);
  const lastSeenRef = useRef<number>(0);

  // Close the active stream the moment the token is cleared (e.g. logout).
  useEffect(() => {
    return tokenStore.subscribe((newToken) => {
      if (!newToken) {
        handleRef.current?.close();
        handleRef.current = null;
      }
    });
  }, []);

  // Connect / reconnect with exponential backoff whenever the user identity
  // changes or the stream drops mid-flight.
  useEffect(() => {
    cancelledRef.current = false;
    hadConnectedRef.current = false;
    attemptRef.current = 0;

    function cleanupReconnect(): void {
      if (reconnectTimeoutRef.current !== null) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
    }

    function scheduleReconnect(): void {
      if (cancelledRef.current) return;
      if (!tokenStore.get()) return;
      if (attemptRef.current > 10) return;

      const delay =
        Math.min(30_000, 1000 * 2 ** attemptRef.current) +
        Math.random() * 1000;
      attemptRef.current += 1;

      cleanupReconnect();
      reconnectTimeoutRef.current = setTimeout(() => {
        reconnectTimeoutRef.current = null;
        doConnect();
      }, delay);
    }

    function doConnect(): void {
      if (cancelledRef.current) return;

      const token = tokenStore.get();
      if (!token || !user) return;

      const apiBase = (import.meta.env.VITE_API_URL ?? "/api").replace(
        /\/+$/,
        "",
      );
      const url = `${apiBase}/notifications/stream`;
      const handle = openSseStream(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      handleRef.current = handle;

      handle.addEventListener("connected", () => {
        if (cancelledRef.current) return;
        hadConnectedRef.current = true;
        attemptRef.current = 0;

        // "While you were away" toast: count notifications that arrived
        // in the React Query cache since lastSeenRef (set on every
        // previous SSE message).
        if (lastSeenRef.current > 0) {
          const entries = queryClient.getQueriesData<NotificationRead[]>({
            queryKey: keys.notifications.all,
          });
          let gapCount = 0;
          for (const [, data] of entries) {
            if (!Array.isArray(data)) continue;
            for (const n of data) {
              if (n.created_at) {
                const t = new Date(n.created_at).getTime();
                if (t > lastSeenRef.current) gapCount++;
              }
            }
          }
          if (gapCount > 0) {
            toast.success(
              gapCount === 1
                ? "1 new notification while you were away"
                : `${gapCount} new notifications while you were away`,
            );
          }
        }
      });

      // P1-11 fix: guard the auth_expired handler against duplicate events.
      // The handler fires unconditionally on every `auth_expired` SSE event;
      // if the backend sends the event more than once (reverse-proxy
      // retries, network glitches) the dialog re-opens mid-typing and
      // discards whatever the user had typed. The ref is reset on every
      // (re)connect so a fresh stream that delivers a real auth_expired
      // (e.g. after a long session) still fires the dialog correctly.
      const authExpiredSeenRef = { current: false };
      handle.addEventListener("auth_expired", () => {
        if (authExpiredSeenRef.current) return;
        authExpiredSeenRef.current = true;
        const returnTo = window.location.pathname + window.location.search;
        tokenStore.clear();
        sessionExpiry.trigger(returnTo);
        handle.close();
      });

      handle.addEventListener("notification", (raw) => {
        const ev = parseEventData(raw.data);
        if (!ev || ev.type !== "notification" || !ev.payload) return;
        handleNotification(queryClient, user.role, ev.payload);
        const t = ev.payload.created_at;
        if (t) lastSeenRef.current = Math.max(lastSeenRef.current, new Date(t).getTime());
      });

      handle.done.finally(() => {
        if (cancelledRef.current) return;
        if (hadConnectedRef.current) scheduleReconnect();
      });
    }

    cleanupReconnect();
    doConnect();

    return () => {
      cancelledRef.current = true;
      cleanupReconnect();
      handleRef.current?.close();
      handleRef.current = null;
    };
  }, [user, queryClient]);
}
