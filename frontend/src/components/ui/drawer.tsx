import { type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

/**
 * Bottom-sheet Drawer for mobile-first interactions. Built on Radix Dialog
 * (overlay + focus trap) but anchored to the bottom of the viewport.
 */
export const Drawer = DialogPrimitive.Root;
export const DrawerTrigger = DialogPrimitive.Trigger;
export const DrawerClose = DialogPrimitive.Close;

export interface DrawerContentProps {
  children: ReactNode;
  className?: string;
  title: string;
  description?: string;
}

export function DrawerContent({ children, className, title, description }: DrawerContentProps) {
  const { t } = useI18n();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-modal bg-black/50 backdrop-blur-sm data-[state=open]:animate-fade-in" />
      <DialogPrimitive.Content
        className={cn(
          "fixed inset-x-0 bottom-0 z-modal grid w-full gap-4 rounded-t-dialog border border-border bg-card p-6 pb-8 shadow-lg",
          "data-[state=open]:animate-slide-up",
          "max-h-[90vh] overflow-y-auto",
          className,
        )}
      >
        {/* Grab handle (decorative; the dialog is draggable via the overlay). */}
        <div
          aria-hidden
          className="mx-auto -mt-2 h-1.5 w-10 rounded-full bg-muted"
        />
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <DialogPrimitive.Title className="text-lg font-semibold text-foreground">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="text-sm text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            ) : (
              <DialogPrimitive.Description className="sr-only">
                {title}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close
            aria-label={t("common.close")}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-button text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
