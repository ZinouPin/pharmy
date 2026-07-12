import { type ReactNode } from "react";
import { NavLink, Outlet } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, LogOutIcon } from "lucide-react";

import { useAuth } from "@/auth";
import { useUnreadCount } from "@/hooks/useNotifications";
import { useLogout } from "@/hooks/useLogout";
import { ROLE_NAV, USER_ROLE_LABEL } from "@/lib/domain";
import { cn } from "@/lib/cn";
import type { UserRole } from "@/types/domain";

import { Badge } from "@/components/ui/badge";
import { Brand } from "@/components/layout/brand";
import { NavIcon } from "@/components/layout/nav-icon";
import { NotificationBell } from "@/components/layout/notification-bell";
import { Container } from "@/components/layout/container";

/**
 * AppShell — responsive authenticated chrome shared by patient/pharmacist/admin.
 *
 * - Mobile  (<lg): top bar + bottom tab bar (thumb-reachable nav).
 * - Desktop (>=lg): left sidebar rail + top bar.
 *
 * The nav items come from ROLE_NAV[role], so the same shell renders different
 * navigation per role without per-role duplication.
 */
export interface AppShellProps {
  /** Which role's navigation to render. Named `navRole` to avoid clashing with
   *  the ARIA `role` attribute (which jsx-a11y/aria-role would otherwise flag). */
  navRole: UserRole;
  /** Optional content max-width cap for the outlet area. */
  size?: "md" | "lg" | "xl";
  children?: ReactNode;
}

export function AppShell({ navRole: role, size = "lg", children }: AppShellProps) {
  const nav = ROLE_NAV[role];
  const { status } = useAuth();
  const { data: unread } = useUnreadCount();
  const unreadCount = unread?.unread_count ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-background lg:flex-row">
      {/* Skip link for keyboard users */}
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside
        className="hidden w-64 shrink-0 border-r border-border bg-card lg:flex lg:flex-col"
        aria-label="Primary"
      >
        <div className="px-5 py-5">
          <Brand subtitle={USER_ROLE_LABEL[role]} />
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {nav.map((item) => (
            <DesktopNavItem key={item.to} item={item} badge={badgeFor(item, unreadCount)} />
          ))}
        </nav>
        <div className="border-t border-border p-3">
          <UserMenu />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-card/80 px-4 backdrop-blur lg:px-6">
          <div className="lg:hidden">
            <Brand />
          </div>
          <div className="hidden flex-1 lg:block" />
          <div className="flex items-center gap-1">
            {/* Status badge for gated pharmacists */}
            {role === "pharmacist" && status && status !== "approved" ? (
              <Badge tone={status === "pending" ? "warning" : "danger"} className="hidden sm:inline-flex">
                {status === "pending" ? "Pending review" : status}
              </Badge>
            ) : null}
            <NotificationBell />
            <div className="hidden lg:block">
              <UserMenu />
            </div>
          </div>
        </header>

        {/* Page content */}
        <main
          id="main-content"
          className="flex-1 pb-24 pt-4 lg:pb-8"
          tabIndex={-1}
        >
          <Container size={size} className="focus:outline-none">
            {children ?? <Outlet />}
          </Container>
        </main>

        {/* Mobile bottom tab bar */}
        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          {nav.slice(0, 5).map((item) => (
            <MobileNavItem key={item.to} item={item} badge={badgeFor(item, unreadCount)} />
          ))}
        </nav>
      </div>
    </div>
  );
}

/* ----------------------------------------------------- helpers */

function badgeFor(item: { badgeKey?: "unread" | "pending" }, unread: number): number | null {
  if (item.badgeKey === "unread") return unread || null;
  return null; // pending approvals count is admin-only and wired on the page
}

/* ----------------------------------------------------- nav items */

function DesktopNavItem({
  item,
  badge,
}: {
  item: { label: string; to: string; icon: Parameters<typeof NavIcon>[0]["name"] };
  badge: number | null;
}) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/admin"}
      className={({ isActive }) =>
        cn(
          "group flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive
            ? "bg-primary-50 text-primary-700"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )
      }
    >
      <NavIcon name={item.icon} className="h-5 w-5 shrink-0" />
      <span className="flex-1">{item.label}</span>
      {badge ? (
        <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-danger-foreground">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </NavLink>
  );
}

function MobileNavItem({
  item,
  badge,
}: {
  item: { label: string; to: string; icon: Parameters<typeof NavIcon>[0]["name"] };
  badge: number | null;
}) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/admin"}
      className={({ isActive }) =>
        cn(
          "flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isActive ? "text-primary" : "text-muted-foreground",
        )
      }
      aria-label={item.label}
    >
      <span className="relative">
        <NavIcon name={item.icon} className="h-5 w-5" />
        {badge ? (
          <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-danger px-1 text-[9px] font-semibold text-danger-foreground">
            {badge > 9 ? "9+" : badge}
          </span>
        ) : null}
      </span>
      <span>{item.label}</span>
    </NavLink>
  );
}

/* ----------------------------------------------------- user menu */

function UserMenu() {
  const { user, role } = useAuth();
  const signOut = useLogout();
  const displayName = user?.name?.trim() || user?.phone || "Account";

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-50 text-sm font-semibold text-primary-700">
            {initials(displayName)}
          </span>
          <span className="hidden min-w-0 flex-1 flex-col lg:flex">
            <span className="truncate text-sm font-medium text-foreground">{displayName}</span>
            {role ? (
              <span className="text-xs capitalize text-muted-foreground">{USER_ROLE_LABEL[role]}</span>
            ) : null}
          </span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[14rem] rounded-md border border-border bg-card p-1 shadow-lg data-[state=open]:animate-fade-in"
        >
          <DropdownMenu.Label className="px-2 py-1.5 text-xs text-muted-foreground">
            Signed in as
            <div className="truncate text-sm font-medium text-foreground">{user?.phone}</div>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-foreground outline-none data-[highlighted]:bg-muted"
            onSelect={() => void signOut()}
          >
            <LogOut className="h-4 w-4" /> Sign out
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-foreground outline-none data-[highlighted]:bg-muted"
            onSelect={() => void signOut({ everywhere: true })}
          >
            <LogOutIcon className="h-4 w-4" /> Sign out everywhere
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function initials(name: string): string {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}
