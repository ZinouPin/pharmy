/**
 * Mandatory OS-notification permission gate.
 *
 * Every authenticated user (patient / pharmacist / admin) must grant browser
 * notification permission before the app is usable. Mounted at the app root
 * as a full-screen splash OVERLAY (z-sticky: below Radix modals and toasts so
 * the session-expired re-login dialog and toasts can still surface on top).
 *
 * States:
 *  - not authenticated / phase still "loading" → nothing.
 *  - permission "granted"                      → nothing (per-browser; once
 *                                                granted it stays until the
 *                                                user changes site settings).
 *  - "unsupported" (no Notification API: iOS Safari without an installed PWA,
 *    some browsers / webviews / private modes) → nothing, app fully usable
 *    (notifications are physically impossible; the PWA install prompt covers
 *    the iOS case).
 *  - "default" → "Enable notifications" screen; the button is the required
 *    user gesture that opens the browser's native permission prompt.
 *  - "denied"  → the browser will NEVER re-prompt; the app goes into
 *    "blocked" mode with browser-settings instructions + a "Check again"
 *    button that re-reads the LIVE value (requestPermission() resolves
 *    instantly, without a prompt, once the user unblocks the site in
 *    settings).
 *
 * Button-driven outcomes are committed to local `effective` state because
 * the permission store only notifies on browser events (PermissionStatus
 * `change` / window `focus`). The local state is re-synced from the store on
 * every change so the gate also unlocks the moment the store flips on its own.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BellRing } from "lucide-react";

import { useAuth } from "@/auth";
import {
  useNotificationPermission,
  type PermissionState,
} from "@/hooks/useNotificationPermission";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";

export function NotificationPermissionGate() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { permission, supported, requestPermission } = useNotificationPermission();
  const [effective, setEffective] = useState<PermissionState>(permission);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEffective(permission);
  }, [permission]);

  if (!user || effective === "granted" || !supported || effective === "unsupported") return null;

  async function handleRequest() {
    setBusy(true);
    try {
      const result = await requestPermission();
      setEffective(result);
      if (result === "granted") {
        toast.success(t("notifications.gate.enabled"));
      }
    } finally {
      setBusy(false);
    }
  }

  const denied = effective === "denied";

  return (
    <div className="fixed inset-0 z-sticky flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <BellRing className="h-7 w-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-lg font-semibold text-foreground">
            {denied ? t("notifications.gate.blockedTitle") : t("notifications.gate.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {denied
              ? t("notifications.gate.blockedDescription")
              : t("notifications.gate.description")}
          </p>
        </div>
        <Button
          className="w-full"
          variant={denied ? "outline" : "default"}
          loading={busy}
          onClick={() => void handleRequest()}
        >
          {denied ? t("notifications.gate.retry") : t("notifications.gate.enable")}
        </Button>
      </div>
    </div>
  );
}