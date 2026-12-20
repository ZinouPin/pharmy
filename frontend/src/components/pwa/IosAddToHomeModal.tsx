import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

export interface IosAddToHomeModalProps {
  open: boolean;
  onClose: () => void;
}

export function IosAddToHomeModal({ open, onClose }: IosAddToHomeModalProps) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={t("pwa.install.iosTitle")}>
        <ol className="list-inside list-decimal space-y-2 text-sm text-muted-foreground">
          <li>{t("pwa.install.iosStep1")}</li>
          <li>{t("pwa.install.iosStep2")}</li>
          <li>{t("pwa.install.iosStep3")}</li>
        </ol>
        <Button className="mt-3 w-full" onClick={onClose}>
          {t("pwa.install.iosClose")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
