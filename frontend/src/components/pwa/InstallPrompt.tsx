import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { useI18n } from "@/i18n";
import { IosAddToHomeModal } from "@/components/pwa/IosAddToHomeModal";

export function InstallPromptBridge() {
  const { mobile, ios, canInstall, dismissed, standalone, prompt, dismissForever } =
    useInstallPrompt();
  const { t } = useI18n();
  const [iosOpen, setIosOpen] = useState(false);
  const triggeredRef = useRef(false);

  useEffect(() => {
    if (!mobile || dismissed || standalone || triggeredRef.current) return;
    triggeredRef.current = true;

    const timer = setTimeout(() => {
      if (canInstall) {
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
        setIosOpen(true);
      } else if (mobile) {
        // Fallback for Android browsers that don't support
        // beforeinstallprompt (Firefox, Samsung Internet, etc.)
        // or where Chrome fired the event before React mounted.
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
  }, [canInstall, mobile, ios, dismissed, standalone, prompt, dismissForever, t]);

  return (
    <IosAddToHomeModal
      open={iosOpen}
      onClose={() => { setIosOpen(false); dismissForever(); }}
    />
  );
}
