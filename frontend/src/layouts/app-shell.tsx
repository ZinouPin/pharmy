import { type ReactNode } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { LogOut, LogOutIcon } from "lucide-react";

import { useAuth } from "@/auth";
import { useUnreadCount } from "@/hooks/useNotifications";
import { useLogout } from "@/hooks/useLogout";
import { ROLE_NAV, USER_ROLE_LABEL } from "@/lib/domain";
import { cn } from "@/lib/cn";
import type { UserRole } from "@/types/domain";

import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import * as DropdownMenu from "@/components/ui/dropdown-menu";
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
 *
 * (Redesign Phase 9.5 — emerald active indicator, token-based radius/z-index,
 * integrated ThemeToggle, UserMenu built on the DropdownMenu + Avatar
 * primitives. No structural/behavioural change to nav, guards, or the layout
 * contract that role-layouts.tsx relies on.)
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
        className="hidden w-[16rem] shrink-0 border-r border-border bg-card lg:flex lg:flex-col"
        aria-label="Primary"
      >
        <div className="px-6 py-6">
          <Brand subtitle={USER_ROLE_LABEL[role]} />
        </div>
        <nav className="flex flex-1 flex-col gap-2 px-4" aria-label="Primary navigation">
          {nav.map((item) => (
            <DesktopNavItem key={item.to} item={item} badge={badgeFor(item, unreadCount)} />
          ))}
        </nav>
        <div className="border-t border-border p-4">
          <UserMenu />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-sticky flex h-14 items-center justify-between gap-2 border-b border-border bg-card/80 px-4 backdrop-blur lg:px-6">
          <div className="lg:hidden">
            <Brand />
          </div>
          <div className="hidden flex-1 lg:block" />
          <div className="flex items-center gap-3">
            {/* Status badge for gated pharmacists */}
            {role === "pharmacist" && status && status !== "approved" ? (
              <Badge tone={status === "pending" ? "warning" : "danger"} className="hidden sm:inline-flex">
                {status === "pending" ? "Pending review" : status}
              </Badge>
            ) : null}
            <ThemeToggle />
            <span className="ml-1"><NotificationBell /></span>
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
          className="fixed inset-x-0 bottom-0 z-sticky flex h-16 items-stretch border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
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
          "group relative flex items-center gap-3 rounded-button px-4 py-3 text-base font-medium transition-colors duration-fast ease-standard",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive
            ? "bg-primary-50 text-primary-700"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )
      }
    >
      {({ isActive }) => (
        <>
          {/* Emerald active indicator bar on the left edge. */}
          <span
            aria-hidden
            className={cn(
              "absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-primary transition-opacity duration-normal ease-standard",
              isActive ? "opacity-100" : "opacity-0",
            )}
          />
          <NavIcon name={item.icon} className="h-6 w-6 shrink-0" />
          <span className="flex-1">{item.label}</span>
          {badge ? (
            <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-badge bg-danger px-1 text-[10px] font-semibold text-danger-foreground">
              {badge > 9 ? "9+" : badge}
            </span>
          ) : null}
        </>
      )}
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
          "flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors duration-fast ease-standard",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isActive ? "text-primary" : "text-muted-foreground",
        )
      }
      aria-label={item.label}
    >
      <span className="relative">
        <NavIcon name={item.icon} className="h-5 w-5" />
        {badge ? (
          <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-badge bg-danger px-1 text-[9px] font-semibold text-danger-foreground">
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
    <DropdownMenu.DropdownMenu>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-button p-3 text-left transition-colors duration-fast ease-standard hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar name={displayName} size="lg" />
          <span className="hidden min-w-0 flex-1 flex-col lg:flex">
            <span className="truncate text-base font-medium text-foreground">{displayName}</span>
            {role ? (
              <span className="text-sm capitalize text-muted-foreground">{USER_ROLE_LABEL[role]}</span>
            ) : null}
          </span>
        </button>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align="end" className="w-60">
        <DropdownMenu.DropdownMenuLabel>
          Signed in as
          <div className="truncate text-sm font-medium text-foreground">{user?.phone}</div>
        </DropdownMenu.DropdownMenuLabel>
        <DropdownMenu.DropdownMenuSeparator />
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut()}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOut aria-hidden /> Sign out
        </DropdownMenu.DropdownMenuItem>
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut({ everywhere: true })}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOutIcon aria-hidden /> Sign out everywhere
        </DropdownMenu.DropdownMenuItem>
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  );
}
