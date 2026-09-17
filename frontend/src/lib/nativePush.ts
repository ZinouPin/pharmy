/**
 * Native push bridge helpers (Android FCM via Capacitor).
 *
 * Why this exists alongside Web Push: standard Web Push cannot play a
 * site-provided sound while backgrounded (WHATWG NotificationOptions has
 * no `sound` member). The native shell delivers through FCM into the
 * `pharmy_alerts` NotificationChannel, which carries the bundled
 * `notification.mp3` — the OS plays it with no page alive.
 *
 * On plain browsers every function here is a safe no-op (Web Push path
 * owns delivery there). Everything is best-effort and never throws.
 */
import { Capacitor } from "@capacitor/core";

/** True only inside the Capacitor native shell (never on the web). */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Payload the native shell registers server-side (mirrors /devices). */
export interface NativeRegistration {
  platform: "android" | "windows";
  token: string;
  app_version: string;
}

async function appVersion(): Promise<string> {
  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    return `${info.name} ${info.version}`.slice(0, 64);
  } catch {
    return "";
  }
}

/**
 * Request notification permission + register with FCM, then store the
 * token server-side. Resolves to the endpoint on success, null when
 * unavailable/denied/failed. Never throws. Android-only for now —
 * returns null on any other native platform until its bridge lands.
 */
export async function ensureNativeRegistered(
  register: (payload: NativeRegistration) => Promise<unknown>,
): Promise<string | null> {
  try {
    if (!isNativeApp()) return null;
    if (Capacitor.getPlatform() !== "android") return null;
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return null;
    // One-shot listeners: removed once the registration settles. Handles
    // are awaited (addListener returns a promise) so there is no
    // self-reference inside the callbacks.
    const settled = deferred<string>();
    const onReg = await PushNotifications.addListener("registration", (t) =>
      settled.resolve(t.value),
    );
    const onErr = await PushNotifications.addListener("registrationError", (e) =>
      settled.reject(new Error(e.error)),
    );
    void PushNotifications.register().catch(settled.reject);
    const token = await settled.promise;
    await onReg.remove().catch(() => undefined);
    await onErr.remove().catch(() => undefined);
    if (!token) return null;
    await register({ platform: "android", token, app_version: await appVersion() });
    return token;
  } catch {
    return null;
  }
}

/** One-shot deferred (listener handles are awaited before use). */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Best-effort logout cleanup for one native token. Never throws. */
export async function unregisterNativeToken(
  unregister: (token: string) => Promise<unknown>,
  token: string,
): Promise<void> {
  try {
    if (!token) return;
    await unregister(token);
  } catch {
    /* best-effort: stale rows are reaped on 404/expired at send time */
  }
}
