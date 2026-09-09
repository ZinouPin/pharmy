/**
 * Native desktop / mobile notifications (Web Notifications API).
 *
 * Bridges the in-page SSE notification to the OS-level notification surface:
 *  - Windows / macOS / Linux desktop (Chrome, Edge, Firefox, Safari): a native
 *    Action Center toast with the Pharmy icon + system sound.
 *  - Android Chrome / iOS Safari 16.4+ (installed PWA): a native banner with
 *    vibration while the tab is backgrounded.
 *
 * The tab must be alive for this to fire (SSE is open). Fully-background
 * delivery (no open tab) is covered by Web Push: the backend POSTs to the
 * browser push service, which wakes `public/sw.js` (`push` event) to show
 * the native notification with the system sound.
 *
 * Design decisions:
 *  - The service-worker path (`registration.showNotification`) is used while
 *    the tab is backgrounded — page-level `new Notification()` is silently
 *    dropped in some background contexts on Android. The SW also owns the
 *    click handler for background notifications (see `public/sw.js`).
 *  - The page-level path (`new Notification`) is used while the tab is
 *    foregrounded — clicking it deep-links via the SPA router without a
 *    reload.
 *  - `silent: true` while the tab is visible: the in-page `notification.mp3`
 *    (playNotificationSound) already beeps, so a second OS beep would double
 *    up. Backgrounded tabs get the audible OS notification.
 *  - Vibration only fires while backgrounded and only when the API exists.
 *  - Every failure path is swallowed: notifications are a best-effort side
 *    effect and must never break the SSE reaction flow (same contract as
 *    `playNotificationSound`).
 *
 * The SPA router is imported dynamically on click (not statically) so this
 * module never pulls the route table into the hot import graph of the SSE
 * stream.
 */

export interface DesktopNotificationPayload {
  id: string;
  type: string;
  title: string;
  message: string;
}

const ICON_URL = "/icons/icon-192x192.png";

/** True when the current browser can show OS-level notifications at all. */
export function isDesktopNotificationSupported(): boolean {
  if (typeof window === "undefined") return false;
  return typeof Notification !== "undefined";
}

/** Current permission state, or "unsupported" when the API is absent. */
export function getDesktopPermission(): NotificationPermission | "unsupported" {
  if (!isDesktopNotificationSupported()) return "unsupported";
  return Notification.permission;
}

/** Ask the browser for notification permission. Never throws. */
export async function requestDesktopPermission(): Promise<NotificationPermission> {
  if (!isDesktopNotificationSupported()) return "denied";
  try {
    return await Notification.requestPermission();
  } catch {
    return "denied";
  }
}

/**
 * Show an OS-level notification for the given payload.
 *
 * @param payload  title/body/type/id of the incoming SSE notification.
 * @param deepLink SPA route to open when the notification is clicked
 *                 (e.g. `/patient/request/<id>`); `null` falls back to "/".
 */
export function showDesktopNotification(
  payload: DesktopNotificationPayload,
  deepLink: string | null,
): void {
  if (!isDesktopNotificationSupported()) return;
  if (Notification.permission !== "granted") return;
  const title = payload.title?.trim();
  if (!title) return;

  // Only in-app SPA routes are navigable; anything else falls back to "/".
  const link = deepLink && deepLink.startsWith("/") ? deepLink : "/";

  const options: NotificationOptions = {
    body: payload.message,
    icon: ICON_URL,
    badge: ICON_URL,
    // Unique per notification row so distinct events never collapse into
    // one toast (the tag must change per event to prevent dedup).
    tag: `${payload.type}:${payload.id}`,
    // Foreground: the in-page mp3 already beeps — skip the OS sound.
    // Background: the OS sound is the only audible signal.
    silent: typeof document !== "undefined" && document.visibilityState === "visible",
    data: { deepLink: link },
  };

  const hidden =
    typeof document !== "undefined" && document.visibilityState !== "visible";
  if (hidden) vibrateIfSupported();

  // SW path while backgrounded (page-level `new Notification()` is silently
  // dropped in some background contexts on Android; the SW also owns the
  // click handler). Foregrounded tabs use the direct path so the click can
  // deep-link through the SPA router without a reload.
  const sw = navigator.serviceWorker;
  if (hidden && sw && typeof sw.ready?.then === "function") {
    sw.ready
      .then((registration) => registration.showNotification(title, options))
      .catch(() => {
        // SW not ready / registration failed — fall back to page-level.
        showDirect(title, options, link);
      });
  } else {
    showDirect(title, options, link);
  }
}

function showDirect(title: string, options: NotificationOptions, link: string): void {
  try {
    const notification = new Notification(title, options);
    notification.onclick = () => {
      notification.close();
      try {
        window.focus();
        navigateTo(link);
      } catch {
        /* ignore: navigation failure must never throw from a click handler */
      }
    };
  } catch {
    /* ignore: notification construction failure (rare) */
  }
}

/** SPA navigation for a clicked foreground notification (cold path). */
function navigateTo(link: string): void {
  void import("@/routes")
    .then(({ router }) => router.navigate(link))
    .catch(() => {
      /* ignore: router unavailable in edge contexts (e.g. tests) */
    });
}

function vibrateIfSupported(): void {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate([200, 100, 200]);
    }
  } catch {
    /* ignore */
  }
}
