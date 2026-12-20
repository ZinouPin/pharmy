const CACHE_NAME = "pharmy-sw-v2";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});

// Native notifications (Phase N1):
// The page shows OS-level notifications via `registration.showNotification()`
// while the tab is backgrounded; the click lands here. The pass-through fetch
// contract is unchanged — this SW does no caching. `data.deepLink` is a
// same-origin SPA path set by the page (`frontend/src/lib/notificationsDesktop.ts`)
// or by the Web Push sender (server-computed deep link in the push payload).
//
// Web Push background delivery (push event below):
// When no Pharmy tab is open (minimised Chrome, backgrounded phone browser,
// closed tab), the browser's push service wakes this worker with a `push`
// event carrying the encrypted notification payload. The worker shows a
// NATIVE notification via `registration.showNotification()` — the OS/browser
// settings then provide the normal notification sound. No `Audio`, no
// `window`, no DOM: none of those exist in this context.
// The notification is intentionally NOT silent (no `silent: true`): omitting
// the flag lets Chrome/Android apply the user's configured notification
// sound. Dedup: when a Pharmy tab is visibly open, the foreground SSE path
// already toasted + beeped, so the push is skipped (clients.visibilityState
// check) instead of double-notifying.
//
// Custom sound — INVESTIGATED 2026-09-09, NOT possible, do NOT add a `sound`
// option here: the WHATWG Notifications spec (`NotificationOptions`) has no
// `sound` member — `silent` (null = platform conventions) is the only
// sound-related control — and Chrome implements exactly that. Google's own
// web.dev docs state "no browser has support for this option", and a
// `sound:` key passed to showNotification() is silently ignored (unknown
// dictionary members never throw). So the background toast ALWAYS uses the
// OS/browser notification sound; Pharmy's notification.mp3 plays ONLY via
// the foreground page (SSE path in notificationsDesktop.ts + lib/sound.ts).
// Playing audio from this worker (Audio/hidden page/autoplay hacks) is
// unreliable by design (no DOM, throttled/frozen context) — never attempt it.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    try {
      data = { title: event.data ? event.data.text() : "" };
    } catch (__) {
      data = {};
    }
  }

  const title = typeof data.title === "string" && data.title.trim()
    ? data.title.trim()
    : "Pharmy";
  const body = typeof data.message === "string" ? data.message : "";
  const tag = `${typeof data.type === "string" ? data.type : "push"}:${typeof data.id === "string" ? data.id : Date.now()}`;
  const rawLink = typeof data.url === "string" ? data.url : "/";
  const deepLink = rawLink.startsWith("/") ? rawLink : "/";

  event.waitUntil(
    (async () => {
      // Foreground dedup: a visible Pharmy tab already handled this event
      // via SSE (toast + mp3). Showing a second native toast would duplicate.
      try {
        const windows = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        const visible = windows.some(
          (c) =>
            c.url.startsWith(self.location.origin) &&
            "visibilityState" in c &&
            c.visibilityState === "visible",
        );
        if (visible) return;
      } catch (_) {
        // matchAll unavailable — fall through and notify (better loud than lost).
      }
      await self.registration.showNotification(title, {
        body,
        icon: "/icons/icon-192x192.png",
        badge: "/icons/icon-192x192.png",
        tag,
        vibrate: [200, 100, 200],
        data: { deepLink },
      });
    })(),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const raw = event.notification.data?.deepLink;
  const deepLink =
    typeof raw === "string" && raw.startsWith("/")
      ? raw
      : "/";

  event.waitUntil(
    (async () => {
      const existing = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of existing) {
        if (client.url.startsWith(self.location.origin)) {
          // Chromium supports navigate(); other engines fall back to focus.
          if (typeof client.navigate === "function") {
            await client.navigate(deepLink);
          }
          return client.focus();
        }
      }
      await self.clients.openWindow(deepLink);
    })(),
  );
});

// No fetch handler — pass-through is the default.
// The SW exists so browsers fire `beforeinstallprompt`, consider the app
// installable, and (since v2) host `notificationclick` for native toasts.
