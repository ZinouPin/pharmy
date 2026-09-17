/**
 * Native push bridge (Android FCM via Capacitor).
 *
 * Mounted once at the app root. On the web this is a complete no-op
 * (`isNativeApp()` false). Inside the native shell it:
 *  - registers the FCM token server-side once per user (POST /devices),
 *  - renders foreground pushes in-app (toast + mp3 + cache invalidate,
 *    mirroring the SSE path — the WebView is alive so Audio works),
 *  - routes notification taps to the server-computed deep link,
 *  - best-effort unregisters the token on logout.
 *
 * Backgrounded/killed delivery needs no JS: FCM shows the system tray
 * notification on the `pharmy_alerts` channel (bundled mp3) and the tap
 * re-enters through `pushNotificationActionPerformed`.
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Capacitor } from "@capacitor/core";
import { keys } from "@/api";
import { devicesApi } from "@/api/devices";
import { useAuth } from "@/auth";
import { playNotificationSound } from "@/lib/sound";
import { ensureNativeRegistered, isNativeApp, unregisterNativeToken } from "@/lib/nativePush";

interface FcmData {
  id?: string;
  type?: string;
  url?: string;
}

function safeLink(raw: unknown): string {
  return typeof raw === "string" && raw.startsWith("/") ? raw : "/";
}

function navigateTo(link: string): void {
  void import("@/routes")
    .then(({ router }) => router.navigate(link))
    .catch(() => {
      /* ignore: router unavailable in edge contexts */
    });
}

export function useNativePush(): void {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const attemptedRef = useRef<string | null>(null);
  const endpointRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isNativeApp()) return;
    let disposed = false;
    const handles: { remove: () => Promise<void> }[] = [];

    async function setup() {
      // Logout transition: best-effort remove the token we registered.
      if (!user) {
        if (endpointRef.current) {
          const token = endpointRef.current;
          endpointRef.current = null;
          attemptedRef.current = null;
          await unregisterNativeToken((t) => devicesApi.unregister(t), token);
        }
        return;
      }
      const key = `${user.id}`;
      if (attemptedRef.current === key) return;
      attemptedRef.current = key;

      const { PushNotifications } = await import("@capacitor/push-notifications");
      if (disposed) return;

      // Foreground push: WebView alive → in-app toast + mp3 (same as SSE).
      const received = await PushNotifications.addListener(
        "pushNotificationReceived",
        (n) => {
          const data = (n.data ?? {}) as FcmData;
          void queryClient.invalidateQueries({ queryKey: keys.notifications.all, exact: false });
          void queryClient.invalidateQueries({ queryKey: keys.requests.all, exact: false });
          toast.success(n.title ?? "Pharmy", { description: n.body ?? String(data.type ?? "") });
          playNotificationSound();
        },
      );
      // Tap (background or foreground): route to the deep link.
      const acted = await PushNotifications.addListener(
        "pushNotificationActionPerformed",
        (action) => {
          navigateTo(safeLink((action.notification.data as FcmData | undefined)?.url));
        },
      );
      handles.push(received, acted);

      const endpoint = await ensureNativeRegistered((payload) =>
        devicesApi.register(payload),
      );
      if (!disposed) endpointRef.current = endpoint;
    }

    void setup();
    return () => {
      disposed = true;
      for (const h of handles) void h.remove().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
}

export function nativePlatform(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return "web";
  }
}
