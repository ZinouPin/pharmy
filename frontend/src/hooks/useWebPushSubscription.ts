/**
 * Web Push subscription bridge (background notifications).
 *
 * Mounted once at the app root. When the user is authenticated AND the
 * Notification permission is granted, it (re-)confirms the browser's push
 * subscription with the backend so background pushes keep working across
 * restarts / key rotations. Best-effort: failures are swallowed — the
 * foreground SSE path is unaffected.
 *
 * The bridge deliberately does NOT request permission itself; the mandatory
 * `NotificationPermissionGate` owns that user gesture.
 */
import { useEffect, useRef } from "react";

import { useAuth } from "@/auth";
import { useNotificationPermission } from "@/hooks/useNotificationPermission";
import { ensurePushSubscribed } from "@/lib/webPush";

export function useWebPushSubscription(): void {
  const { user } = useAuth();
  const { permission } = useNotificationPermission();
  const attemptedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) return;
    if (permission !== "granted") return;
    // One attempt per user per permission-grant; re-runs when the user or
    // the permission state changes (e.g. grant after install, login switch).
    const key = `${user.id}:${permission}`;
    if (attemptedRef.current === key) return;
    attemptedRef.current = key;
    void ensurePushSubscribed();
  }, [user, permission]);
}
