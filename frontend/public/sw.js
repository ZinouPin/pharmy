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
// same-origin SPA path set by the page (`frontend/src/lib/notificationsDesktop.ts`).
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
