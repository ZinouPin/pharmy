import { useI18n } from "@/i18n";
import { useUnreadCount } from "@/hooks/useNotifications";
import { ROLE_NAV, USER_ROLE_LABEL_KEY } from "@/lib/domain";
import type { UserRole } from "@/types/domain";
import { Brand } from "@/components/layout/brand";
import { SidebarNavItem } from "@/components/layout/sidebar-nav-item";
import { UserMenu } from "@/components/layout/user-menu";
import { LanguageToggle } from "@/components/layout/language-toggle";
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
      className="relative hidden w-[260px] shrink-0 overflow-hidden lg:flex lg:flex-col"
      aria-label="Primary"
    >
      {/* Background layers — stacked below content */}
      {/* 1. Subtle vertical gradient */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 bg-gradient-to-b from-white to-[#F8FCFB]"
      />
      {/* 2. Mint radial glow behind the logo area */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-48"
        style={{
          background: "radial-gradient(60% 100% at 50% 0%, rgba(16,185,129,0.08) 0%, transparent 70%)",
        }}
      />
      {/* 3. Soft blue radial glow near the bottom-left */}
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 z-0 h-72 w-56"
        style={{
          background: "radial-gradient(100% 100% at 0% 100%, rgba(59,130,246,0.05) 0%, transparent 65%)",
        }}
      />
      {/* 4. Very light right-edge highlight for depth */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 z-0 w-px"
        style={{
          background: "linear-gradient(to bottom, transparent, rgba(17,24,39,0.06), transparent)",
        }}
      />
      {/* 5. Subtle glass top-edge highlight */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-px bg-white/60"
      />

      {/* Foreground content */}
      <div className="relative z-10 flex flex-1 flex-col px-6 pt-7 pb-5">
        {/* Logo block */}
        <div className="relative mb-6">
          {/* Ambient mint glow behind the logo */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-2 h-16 w-32 -translate-x-1/2 rounded-full bg-emerald-400/10 blur-2xl"
          />
          <Brand subtitle={t(USER_ROLE_LABEL_KEY[role])} />
        </div>

        {/* Navigation */}
        <nav className="flex flex-1 flex-col gap-1.5" aria-label="Primary navigation">
          {nav.map((item) => (
            <SidebarNavItem
              key={item.to}
              item={item}
              badge={badgeFor(item, unreadCount)}
            />
          ))}
        </nav>

        {/* Bottom-anchored user menu */}
        <div className="mt-auto pt-4">
          <Separator subtle className="mb-4" />
          <div className="mb-2">
            <LanguageToggle />
          </div>
          <UserMenu />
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
