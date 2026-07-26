import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { toast } from "sonner";

import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { useI18n } from "@/i18n";
import { IosAddToHomeModal } from "@/components/pwa/IosAddToHomeModal";

export function InstallPromptBridge() {
  const { ios, canInstall, dismissed, standalone, prompt, dismissForever } =
    useInstallPrompt();
  const { t } = useI18n();
  const [iosOpen, setIosOpen] = useState(false);
  const firedRef = useRef(false);

  useEffect(() => {
    if (dismissed || standalone) return;

    const timer = setTimeout(() => {
      if (firedRef.current) return;
      firedRef.current = true;

      const sharedStyle: CSSProperties = {
        padding: "16px 20px",
        fontSize: "15px",
        borderRadius: "12px",
        boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
      };
      const cancelBtnStyle: CSSProperties = {
        borderRadius: "8px",
        fontWeight: 500,
        fontSize: "14px",
        padding: "10px 18px",
        border: "1px solid hsl(150, 14%, 90%)",
        background: "transparent",
        color: "hsl(160, 8%, 42%)",
      };

      if (canInstall) {
        // Chrome (desktop or Android) — native install dialog.
        toast(t("pwa.install.title"), {
          description: t("pwa.install.description"),
          duration: 12000,
          style: sharedStyle,
          actionButtonStyle: {
            backgroundColor: "hsl(160, 84%, 39%)",
            color: "#FFFFFF",
            borderRadius: "8px",
            fontWeight: 600,
            fontSize: "14px",
            padding: "10px 18px",
            border: "none",
          },
          cancelButtonStyle: cancelBtnStyle,
          action: {
            label: t("pwa.install.installButton"),
            onClick: () => { void prompt(); },
          },
          cancel: {
            label: t("pwa.install.notNowButton"),
            onClick: () => { dismissForever(); },
          },
        });
      } else if (ios) {
        // iOS Safari — instructions modal.
        setIosOpen(true);
      } else {
        // Fallback for browsers that don't fire beforeinstallprompt
        // (Firefox, Safari desktop, Samsung Internet, etc.) or where
        // the event fired before React mounted.
        toast(t("pwa.install.fallbackTitle"), {
          description: t("pwa.install.fallbackDescription"),
          duration: 12000,
          style: sharedStyle,
          cancelButtonStyle: cancelBtnStyle,
          cancel: {
            label: t("pwa.install.fallbackClose"),
            onClick: () => { dismissForever(); },
          },
        });
      }
    }, 4000);

    return () => clearTimeout(timer);
  }, [canInstall, ios, dismissed, standalone, prompt, dismissForever, t]);

  return (
    <IosAddToHomeModal
      open={iosOpen}
      onClose={() => { setIosOpen(false); dismissForever(); }}
    />
  );
}
