const CACHE_NAME = "pharmy-sw-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clients.claim());
});

self.addEventListener("fetch", () => {
  // Pass-through — no precaching yet.
  // The service worker exists solely so browsers fire
  // `beforeinstallprompt` and consider the app installable.
});
