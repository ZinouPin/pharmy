import { useRef } from "react";
import { X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

import { useI18n, type Locale } from "@/i18n";
import { useUnreadCount } from "@/hooks/useNotifications";
import { ROLE_NAV, USER_ROLE_LABEL_KEY } from "@/lib/domain";
import { cn } from "@/lib/cn";
import { Brand } from "@/components/layout/brand";
import { SidebarNavItem } from "@/components/layout/sidebar-nav-item";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { badgeFor } from "@/layouts/sidebar";

export interface AdminMobileNavProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AdminMobileNav({ open, onOpenChange }: AdminMobileNavProps) {
  const { t } = useI18n();
  const nav = ROLE_NAV.admin;
  const { data: unread } = useUnreadCount();
  const unreadCount = unread?.unread_count ?? 0;
  const closeRef = useRef<HTMLButtonElement>(null);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-modal bg-black/50 backdrop-blur-sm data-[state=open]:animate-fade-in"
        />
        <DialogPrimitive.Content
          className={cn(
            "fixed start-0 top-0 bottom-0 z-modal flex w-[280px] flex-col bg-card sm:w-[320px]",
            "border-e border-border shadow-lg",
            "data-[state=open]:animate-slide-up",
            "focus-visible:outline-none",
          )}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            closeRef.current?.focus();
          }}
        >
          {/* Close button — top-right */}
          <DialogPrimitive.Close
            ref={closeRef}
            aria-label={t("nav.openMenu")}
            className="absolute end-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-button text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>

          {/* Logo block */}
          <div className="px-6 pt-8 pb-2">
            <Brand subtitle={t(USER_ROLE_LABEL_KEY.admin)} />
          </div>

          {/* Scrollable nav items */}
          <nav
            className="flex-1 overflow-y-auto px-3 py-4"
            aria-label={t("nav.primary")}
          >
            <div className="flex flex-col gap-1">
              {nav.map((item) => (
                <SidebarNavItem
                  key={item.to}
                  item={item}
                  badge={badgeFor(item, unreadCount)}
                />
              ))}
            </div>
          </nav>

          {/* Bottom-anchored language toggle */}
          <div className="border-t border-border px-6 py-4">
            <LanguageToggle />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
