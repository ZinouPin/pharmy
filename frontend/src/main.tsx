import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { initSentry } from "@/lib/sentry";

// Inter — self-hosted via @fontsource (Phase 9.5, D3). Previously the Tailwind
// stack referenced Inter but it was never loaded, so the app fell back to
// Segoe UI / system fonts. Weights 400/500/600/700 cover the whole UI.
//
// Phase P1 (perf): previously imported `@fontsource/inter/{400,500,600,700}.css`
// which declared 4 weights × 7 script subsets (latin, latin-ext, cyrillic,
// cyrillic-ext, greek, greek-ext, vietnamese) = 28 @font-face declarations
// and 56 emitted woff/woff2 files. Pharmy only renders Latin + Latin-ext
// (English + French UI strings); Arabic falls back to system fonts. Switching
// to the per-subset CSS files drops the unused subsets and ships only the
// 8 @font-face declarations we actually need (16 font files total).
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-ext-400.css";
import "@fontsource/inter/latin-ext-500.css";
import "@fontsource/inter/latin-ext-600.css";
import "@fontsource/inter/latin-ext-700.css";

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
