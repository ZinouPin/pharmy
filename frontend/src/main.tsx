import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";

// Inter — self-hosted via @fontsource (Phase 9.5, D3). Previously the Tailwind
// stack referenced Inter but it was never loaded, so the app fell back to
// Segoe UI / system fonts. Weights 400/500/600/700 cover the whole UI.
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";

import "@/styles/globals.css";
import { App } from "@/app";

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;
if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || "development",
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.05,
  });
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found in index.html");
}

// Register service worker in production builds only.
// In development, the SW would fight Vite HMR's own caching.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    // SW registration is best-effort; failure should never block the app.
  });
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
