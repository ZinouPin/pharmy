const CACHE_NAME = "pharmy-sw-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});

// No fetch handler — pass-through is the default.
// The SW exists solely so browsers fire `beforeinstallprompt`
// and consider the app installable.
