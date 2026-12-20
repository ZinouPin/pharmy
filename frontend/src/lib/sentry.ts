/**
 * Lazy Sentry loader.
 *
 * Why: `@sentry/react` is ~50 KB raw / ~15 KB gzip. Statically importing it
 * from `main.tsx` and `App.tsx` forces it into the initial bundle, where it
 * competes with app code for parse/eval time during the critical first paint.
 *
 * This wrapper keeps `@sentry/react` in its own dynamic-import chunk that
 * loads on `requestIdleCallback` (with a 3s safety timeout) so it never
 * blocks first paint, while still:
 *   - initialising the SDK once on app boot
 *   - buffering any `captureException` calls fired before the SDK is ready
 *     and replaying them once init resolves
 *
 * Behaviour is identical to a static `Sentry.init(...)` for all errors that
 * occur after the idle-callback fires (typically <100 ms after first paint
 * on a modern device). Errors during the brief pre-init window are buffered
 * (up to 20) and flushed in order.
 */

type SentryModule = typeof SentryTypeImport;

// `import type` is erased at compile time so this does NOT pull
// `@sentry/react` into the main bundle — the runtime import() inside
// `initSentry` is the only path that loads the SDK.
import type * as SentryTypeImport from "@sentry/react";

let sentryModule: SentryModule | null = null;
let initStarted = false;
const preInitBuffer: Array<{ error: Error }> = [];
const PRE_INIT_BUFFER_MAX = 20;

/**
 * Kick off Sentry initialisation on idle. No-op when no DSN is configured
 * (dev / CI / builds without `VITE_SENTRY_DSN`).
 */
export function initSentry(): void {
  if (initStarted) return;
  initStarted = true;

  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return;

  const load = (): void => {
    import("@sentry/react")
      .then((Sentry) => {
        sentryModule = Sentry;
        Sentry.init({
          dsn,
          environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || "development",
          integrations: [Sentry.browserTracingIntegration()],
          tracesSampleRate: 0.05,
        });
        // Drain any errors captured before Sentry was ready, in order.
        const buffered = preInitBuffer.splice(0, preInitBuffer.length);
        for (const { error } of buffered) {
          Sentry.captureException(error);
        }
      })
      .catch((err) => {
        // Best-effort — Sentry must never break the app.
        // eslint-disable-next-line no-console
        console.warn("[sentry] lazy init failed", err);
      });
  };

  // Prefer `requestIdleCallback` so Sentry loads after first paint.
  // Fall back to a setTimeout on browsers without rIC (older Safari).
  const ric = (
    typeof window !== "undefined" &&
    (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback
  );
  if (typeof ric === "function") {
    (window as unknown as {
      requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback(load, { timeout: 3000 });
  } else {
    setTimeout(load, 1500);
  }
}

/**
 * Report an error to Sentry. If the SDK is not yet loaded, the error is
 * buffered (up to `PRE_INIT_BUFFER_MAX`) and replayed once `initSentry`
 * resolves. Always safe to call before `initSentry` runs.
 */
export function captureException(error: unknown): void {
  if (sentryModule) {
    sentryModule.captureException(error);
    return;
  }
  if (preInitBuffer.length < PRE_INIT_BUFFER_MAX) {
    preInitBuffer.push({
      error: error instanceof Error ? error : new Error(String(error)),
    });
  }
  // eslint-disable-next-line no-console
  console.error("[pre-sentry]", error);
}
