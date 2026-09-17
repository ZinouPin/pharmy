import { useEffect, useMemo, useRef, useState, useCallback, lazy, Suspense } from "react";
import { RouterProvider } from "react-router-dom";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { Toaster, toast } from "sonner";
import { captureException } from "@/lib/sentry";

import { router } from "@/routes";
import { AuthProvider, useAuth } from "@/auth";
import { sessionExpiry } from "@/auth/sessionExpiry";
import { configureHttp, type HttpError } from "@/api/client";
import { createQueryClient } from "@/lib/queryClient";
import { useCrossTabInvalidator } from "@/lib/crossTab";
import { useNativePush } from "@/hooks/useNativePush";
import { useNotificationStream } from "@/hooks/useNotificationStream";
import { usePresenceHeartbeat } from "@/hooks/usePresenceHeartbeat";
import { useWebPushSubscription } from "@/hooks/useWebPushSubscription";
import { InstallPromptBridge } from "@/components/pwa/InstallPrompt";
import { NotificationPermissionGate } from "@/components/notifications/NotificationPermissionGate";
import { ErrorBoundary } from "@/components/feedback/error-boundary";
import { I18nProvider, useI18n } from "@/i18n";
import { ThemeProvider } from "@/theme";
import { SplashFallback } from "@/components/scene/SplashFallback";

/**
 * App root (F1.10 / F2.4 — global API error handling).
 *
 * The axios client delegates side effects to a `HttpHandlers` registry; here we
 * install handlers that translate 401/403/503/5xx into UX:
 *  - 401 → open the SessionExpiredDialog in-place (preserving the route), NOT
 *         a full-page redirect.
 *  - 403 → generic toast (status-gating signals are handled per-call by guards).
 *  - 503 → maintenance page (non-admin).
 *  - 5xx → toast with request id.
 */
export function App() {
  const queryClient = useMemo(() => createQueryClient(), []);

  return (
    <ErrorBoundary onError={(error) => captureException(error)}>
      <ThemeProvider>
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
            <AppShell />
          </AuthProvider>
          {import.meta.env.DEV ? <ReactQueryDevtools initialIsOpen={false} /> : null}
          </QueryClientProvider>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

const LOADER_SESSION_KEY = "pharmy.loader.seen.v1";

function AppShell() {
  // Remove the static <div id="pharmy-loading-screen"> rendered by index.html.
  // This must run unconditionally (not inside LoadingScreen) so the placeholder
  // is gone even when the loading screen is skipped on a refresh.
  useEffect(() => {
    const el = document.getElementById("pharmy-loading-screen");
    if (el) el.remove();
  }, []);

  const { phase } = useAuth();
  const isReady = phase !== "loading";
  const [seen] = useState(() => sessionStorage.getItem(LOADER_SESSION_KEY) === "1");
  const [showLoader, setShowLoader] = useState(!seen);

  const LoadingScreen = lazy(() =>
    import("@/components/scene/LoadingScreen").then((m) => ({ default: m.LoadingScreen })),
  );

  const handleComplete = useCallback(() => {
    sessionStorage.setItem(LOADER_SESSION_KEY, "1");
    setShowLoader(false);
  }, []);

  if (seen || !showLoader) {
    return (
      <>
        <HttpHandlersSetup />
        <CrossTabInvalidator />
        <NotificationStreamBridge />
        <PresenceHeartbeatBridge />
        <NativePushBridge />
        <WebPushBridge />
        <NotificationPermissionGate />
        <InstallPromptBridge />
        <RouterProvider router={router} />
        <Toaster
          position="top-center"
          richColors
          closeButton
          toastOptions={{ duration: 5000 }}
        />
      </>
    );
  }

  return (
    <Suspense fallback={<SplashFallback />}>
      <LoadingScreen isReady={isReady} onComplete={handleComplete} />
    </Suspense>
  );
}

/**
 * Subscribes every tab to the cross-tab invalidation bus (F2.10 follow-up).
 * When any other tab calls `bus.emit(...)` (e.g. on a successful mutation),
 * the matching query caches here are invalidated so the UI re-fetches and
 * catches up without manual refresh. Mounted ONCE at the app root, sibling
 * of `<HttpHandlersSetup />`.
 */
function CrossTabInvalidator() {
  useCrossTabInvalidator();
  return null;
}

/**
 * Opens a Server-Sent Events connection to the backend and refreshes
 * React Query caches when a notification is pushed. The bridge is
 * always mounted; the underlying hook is a no-op when no auth token
 * is present (e.g. on the login/register screens).
 *
 * Works in tandem with the `useUnreadCount` polling (30s) — the poll
 * remains the safety net for tab-hibernation / proxy-disconnect
 * scenarios where SSE may have dropped silently.
 */
export function NotificationStreamBridge() {
  useNotificationStream();
  return null;
}

/**
 * Pharmacist presence heartbeat for Open Services. No-op for every
 * other role; the hook itself gates on approved-pharmacist status.
 */
function PresenceHeartbeatBridge() {
  usePresenceHeartbeat();
  return null;
}

/**
 * Native push bridge (Android FCM via Capacitor). Complete no-op on the
 * web; inside the native shell it registers the FCM token (POST /devices),
 * renders foreground pushes in-app, and routes notification taps.
 */
function NativePushBridge() {
  useNativePush();
  return null;
}

/**
 * Confirms the browser's Web Push subscription with the backend so native
 * notifications keep arriving when no Pharmy tab is open (minimised Chrome,
 * backgrounded phone browser, closed tab). Best-effort side effect only;
 * the foreground SSE path is unaffected.
 */
function WebPushBridge() {
  useWebPushSubscription();
  return null;
}

/**
 * Installs the HTTP error handlers into the axios client (runs once).
 * The 401 path triggers the in-app SessionExpiredDialog instead of redirecting.
 */
function HttpHandlersSetup() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const installed = useRef(false);

  useEffect(() => {
    if (installed.current) return;
    installed.current = true;

    configureHttp({
      onUnauthorized: (_error: HttpError) => {
        // Clear cached server data so no stale patient info lingers.
        void queryClient.clear();
        // Don't redirect away if the user is already on an auth screen.
        const path = window.location.pathname + window.location.search;
        if (path.startsWith("/login") || path.startsWith("/register")) {
          return;
        }
        // Refresh interceptor tried and failed — session is truly expired.
        // Open the in-app re-login dialog, preserving the current route.
        sessionExpiry.trigger(path);
      },
      onForbidden: (error: HttpError) => {
        // Status-gating signals are surfaced to the caller (caught per-call);
        // only generic 403s get a toast.
        if (!/suspended|approved|inactive/i.test(error.message)) {
          toast.error(t("errors.forbidden"));
        }
      },
      onMaintenance: (_error: HttpError) => {
        if (!window.location.pathname.startsWith("/admin")) {
          window.location.assign("/maintenance");
        }
      },
      onServerError: (error: HttpError) => {
        toast.error(error.message || t("errors.server"), {
          description: error.requestId ? t("errors.requestPrefix")+": "+error.requestId : undefined,
        });
      },
    });
  }, [queryClient]);

  return null;
}
