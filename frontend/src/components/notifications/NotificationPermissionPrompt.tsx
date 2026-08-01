/**
 * Notification-permission soft prompt (native desktop/mobile notifications).
 *
 * Mounted once at the app root as a no-DOM sibling of `<NotificationStreamBridge />`.
 * It listens for the `pharmy:notification-received` event that the SSE stream
 * dispatches on every incoming notification and, when the browser permission
 * is still "default", invites the user to enable OS-level notifications:
 *
 *  - Never asked before          → full Dialog (strongest context: a real
 *                                  notification just arrived).
 *  - Dismissed within 24h        → small toast re-ask, once per session.
 *  - Dismissed more than 24h ago → full Dialog again.
 *  - Granted / denied / unsupported → no UI at all.
 *
 * Opt-in by design: the browser's own permission dialog is only ever reached
 * through the explicit "Enable" button; "Not now" is honoured with a 24h
 * cool-down (mirrors the PWA install prompt pattern).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useNotificationPermission } from "@/hooks/useNotificationPermission";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";

export const NOTIFICATION_PROMPT_DISMISS_KEY = "pharmy.notif-softprompt.dismissed-at.v1";
export const NOTIFICATION_RECEIVED_EVENT = "pharmy:notification-received";

const DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export function NotificationPermissionBridge() {
  const { t } = useI18n();
  const { permission, supported, requestPermission } = useNotificationPermission();
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const fullPromptedRef = useRef(false);
  const sessionToastRef = useRef(false);

  useEffect(() => {
    function onNotificationReceived() {
      if (!supported || permission !== "default") return;

      const dismissedAt = Number(localStorage.getItem(NOTIFICATION_PROMPT_DISMISS_KEY) ?? 0);
      const inCooldown = dismissedAt > 0 && Date.now() - dismissedAt < DISMISS_COOLDOWN_MS;

      if (inCooldown) {
        // Previously dismissed — smaller re-ask, once per session.
        if (sessionToastRef.current) return;
        sessionToastRef.current = true;
        toast(t("notifications.permissionPrompt.title"), {
          description: t("notifications.permissionPrompt.description"),
          action: {
            label: t("notifications.permissionPrompt.enable"),
            onClick: () => {
              void handleEnable();
            },
          },
        });
        return;
      }

      // Never asked (or cool-down expired) — full dialog, once per session.
      if (fullPromptedRef.current) return;
      fullPromptedRef.current = true;
      setOpen(true);
    }

    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, onNotificationReceived);
    return () => window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, onNotificationReceived);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission, supported, t]);

  async function handleEnable() {
    setRequesting(true);
    const result = await requestPermission();
    setRequesting(false);
    setOpen(false);
    if (result === "granted") {
      toast.success(t("notifications.permissionPrompt.enabled"));
    } else if (result === "denied") {
      toast.error(t("notifications.permissionPrompt.blocked"));
    }
  }

  function handleDismiss() {
    localStorage.setItem(NOTIFICATION_PROMPT_DISMISS_KEY, String(Date.now()));
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleDismiss();
      }}
    >
      <DialogContent title={t("notifications.permissionPrompt.title")}>
        <p className="text-sm text-muted-foreground">
          {t("notifications.permissionPrompt.description")}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={handleDismiss}>
            {t("notifications.permissionPrompt.notNow")}
          </Button>
          <Button loading={requesting} onClick={() => void handleEnable()}>
            {t("notifications.permissionPrompt.enable")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
