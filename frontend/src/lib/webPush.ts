/**
 * Web Push subscription helpers (background notifications).
 *
 * Why this exists: the SSE stream + in-page `Audio` only work while a Pharmy
 * tab is alive. When Chrome is minimised, the browser is backgrounded, or the
 * tab is closed, the page may be frozen or gone entirely — so sound/toast
 * from React can never fire. The browser's push service wakes the service
 * worker (`push` event in `public/sw.js`) which shows a native OS
 * notification; the OS/browser settings then provide the normal notification
 * sound. No `Audio`, no `window`, no DOM in that path.
 *
 * Subscription lifecycle lives here; the service worker owns delivery.
 * Everything is best-effort and never throws into the app bootstrap.
 */
import { pushApi } from "@/api/push";

export interface PushKeys {
  p256dh: string;
  auth: string;
}

/** True when the browser can do Web Push at all. */
export function isWebPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

/** Convert a base64url VAPID public key to the Uint8Array PushManager wants. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

/** Extract the serialisable subscription JSON for the backend. */
export function toSubscriptionPayload(
  subscription: PushSubscription,
): { endpoint: string; keys: PushKeys } | null {
  const json = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;
  return {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  };
}

/**
 * Subscribe (or re-confirm) this browser for Web Push and register the
 * subscription server-side. Resolves to the endpoint URL on success, null
 * when push is unavailable / blocked / failed. Never throws.
 */
export async function ensurePushSubscribed(
  deps: {
    getVapidKey: () => Promise<{ public_key: string }>;
    registerSubscription: (payload: {
      endpoint: string;
      keys: PushKeys;
      user_agent: string;
    }) => Promise<unknown>;
  } = defaultDeps,
): Promise<string | null> {
  try {
    if (!isWebPushSupported()) return null;
    if (Notification.permission !== "granted") return null;
    const registration = await navigator.serviceWorker.ready;
    const { public_key } = await deps.getVapidKey();
    if (!public_key) return null;
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(public_key),
      }));
    const payload = toSubscriptionPayload(subscription);
    if (!payload) return null;
    await deps.registerSubscription({
      ...payload,
      user_agent: navigator.userAgent.slice(0, 512),
    });
    return payload.endpoint;
  } catch {
    return null;
  }
}

const defaultDeps = {
  getVapidKey: () => pushApi.vapidKey(),
  registerSubscription: (payload: {
    endpoint: string;
    keys: PushKeys;
    user_agent: string;
  }) => pushApi.subscribe(payload),
};
