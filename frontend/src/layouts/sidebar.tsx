import { useI18n } from "@/i18n";
import { useUnreadCount } from "@/hooks/useNotifications";
import { ROLE_NAV, USER_ROLE_LABEL_KEY } from "@/lib/domain";
import type { UserRole } from "@/types/domain";
import { Brand } from "@/components/layout/brand";
import { SidebarNavItem } from "@/components/layout/sidebar-nav-item";
import { UserMenu } from "@/components/layout/user-menu";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";

export interface SidebarProps {
  navRole: UserRole;
}

export function Sidebar({ navRole: role }: SidebarProps) {
  const { t } = useI18n();
  const nav = ROLE_NAV[role];
  const { data: unread } = useUnreadCount();
  const unreadCount = unread?.unread_count ?? 0;

  return (
    <aside
      className="relative hidden w-[260px] shrink-0 overflow-hidden border-e border-border bg-card lg:flex lg:flex-col"
      aria-label="Primary"
    >
      {/* Background layers — theme tokens only (no hardcoded light colors),
          stacked below content. The mint radial glows use the primary token
          at low opacity so they adapt to dark mode. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-48 bg-[radial-gradient(60%_100%_at_50%_0%,hsl(var(--primary)/0.08)_0%,transparent_70%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-0 start-0 z-0 h-72 w-56 bg-[radial-gradient(100%_100%_at_0%_100%,hsl(var(--primary)/0.05)_0%,transparent_65%)]"
      />

      {/* Foreground content */}
      <div className="relative z-10 flex flex-1 flex-col px-4 pb-5 pt-6">
        {/* Logo block + role badge */}
        <div className="mb-6 flex items-center gap-2 px-2">
          <Brand />
          <Badge tone="primary" className="ms-auto">
            {t(USER_ROLE_LABEL_KEY[role])}
          </Badge>
        </div>

        {/* Navigation */}
        <p
          aria-hidden
          className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground/70"
        >
          {t("nav.menuSection")}
        </p>
        <nav className="flex flex-1 flex-col gap-1" aria-label="Primary navigation">
          {nav.map((item) => (
            <SidebarNavItem
              key={item.to}
              item={item}
              badge={badgeFor(item, unreadCount)}
            />
          ))}
        </nav>

        {/* Bottom-anchored user card */}
        <div className="mt-auto pt-4">
          <Separator subtle className="mb-4" />
          <div className="mb-2">
            <LanguageToggle className="w-full" />
          </div>
          <div className="rounded-xl border border-border bg-muted/40 p-1">
            <UserMenu />
          </div>
        </div>
      </div>
    </aside>
  );
}

/* badge helper — shared with MobileNavItem in app-shell */
export function badgeFor(
  item: { badgeKey?: "unread" | "pending" },
  unread: number,
): number | null {
  if (item.badgeKey === "unread") return unread || null;
  return null;
}
