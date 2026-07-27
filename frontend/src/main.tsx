import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { initSentry } from "@/lib/sentry";

// Inter — self-hosted via @fontsource-variable (Phase P1 perf). Previously
// imported 8 static CSS files (4 weights × 2 subsets = 16 woff/woff2 files,
// ~240 KiB). The variable font bundles all weights (100-900) into 2 subset
// woff2 files (~133 KiB) and avoids the 8-request font waterfall on LCP.
import "@/styles/inter-variable.css";

// Noto Sans Arabic — variable weight Arabic typeface (Phase F9 i18n). The
// font-feature is auto-switched via `:lang(ar)` in globals.css; the JS
// import here makes Vite emit the woff2 file to the build output.
import "@fontsource-variable/noto-sans-arabic";

import "@/styles/globals.css";
import { App } from "@/app";

// Defer Sentry init to an idle callback so the SDK (~15 KB gzip) loads in
// its own chunk AFTER first paint, never blocking the initial render.
// Errors raised before the SDK is ready are buffered and replayed on init.
initSentry();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found in index.html");
}

// Register service worker in production builds only.
// In development, the SW would fight Vite HMR's own caching.
//
// Phase P2 (perf): registration is deferred to `requestIdleCallback` (with a
// 4 s safety timeout) so the SW fetch/install cycle never competes with the
// first paint or the auth bootstrap. The SW itself is a pass-through (no
// precache), so registering it 100–500 ms later has zero UX impact — it only
// matters for the second session onwards (PWA install prompt, offline shell).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  const register = (): void => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // SW registration is best-effort; failure should never block the app.
    });
  };
  const ric = (
    typeof window !== "undefined" &&
    (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback
  );
  if (typeof ric === "function") {
    (window as unknown as {
      requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback(register, { timeout: 4000 });
  } else {
    setTimeout(register, 2000);
  }
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
