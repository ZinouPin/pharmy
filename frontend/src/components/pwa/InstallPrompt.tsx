import { useEffect, useRef, useState } from "react";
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

      if (canInstall) {
        // Chrome (desktop or Android) — native install dialog.
        toast(t("pwa.install.title"), {
          description: t("pwa.install.description"),
          duration: 12000,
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
