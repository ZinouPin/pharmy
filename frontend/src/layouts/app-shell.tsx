import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Menu } from "lucide-react";

import { useAuth } from "@/auth";
import { useUnreadCount } from "@/hooks/useNotifications";
import { ROLE_NAV } from "@/lib/domain";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";
import type { UserRole } from "@/types/domain";

import { Sidebar, badgeFor } from "@/layouts/sidebar";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Brand } from "@/components/layout/brand";
import { NavIcon } from "@/components/layout/nav-icon";
import { NotificationBell } from "@/components/layout/notification-bell";
import { Container } from "@/components/layout/container";
import { UserMenu } from "@/components/layout/user-menu";
import { AdminMobileNav } from "@/layouts/admin-mobile-nav";

/**
 * AppShell — responsive authenticated chrome shared by patient/pharmacist/admin.
 *
 * - Mobile  (<lg): top bar + bottom tab bar (thumb-reachable nav).
 * - Desktop (>=lg): premium left sidebar rail + top bar.
 *
 * The nav items come from ROLE_NAV[role], so the same shell renders different
 * navigation per role without per-role duplication.
 *
 * Patient pages render a subtle background image behind the content area.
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
  const { status } = useAuth();
  const { data: unread } = useUnreadCount();
  const { t } = useI18n();
  const unreadCount = unread?.unread_count ?? 0;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-background lg:flex-row">
      {/* Skip link for keyboard users */}
      <a href="#main-content" className="skip-link">
        {t("common.skipToContent")}
      </a>

      {/* Desktop sidebar (premium) */}
      <Sidebar navRole={role} />

      {/* Main column */}
      <div className="flex min-h-screen flex-1 flex-col">
        {/* WCO title bar — desktop PWA only. Hidden by default, shown by
            the media query in globals.css when display-mode is
            window-controls-overlay. The drag region lets users move the
            window; interactive children have -webkit-app-region: no-drag. */}
        <div className="wco-titlebar">
          <Brand />
        </div>

        {/* Top bar */}
        <header className="sticky top-0 z-sticky flex h-14 items-center justify-between gap-2 border-b border-border bg-card/80 px-4 backdrop-blur lg:px-6">
          <div className="flex items-center gap-2 lg:hidden">
            {role === "admin" ? (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label={t("nav.openMenu")}
                className="inline-flex items-center justify-center rounded-md p-2 text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Menu className="h-5 w-5" aria-hidden />
              </button>
            ) : null}
            <Brand />
          </div>
          <div className="hidden flex-1 lg:block" />
          <div className="flex items-center gap-3">
            {/* Status badge for gated pharmacists */}
            {role === "pharmacist" && status && status !== "approved" ? (
              <Badge tone={status === "pending" ? "warning" : "danger"} className="hidden sm:inline-flex">
                {status === "pending" ? t("status.pending") : status}
              </Badge>
            ) : null}
            <ThemeToggle />
            <span className="ml-1"><NotificationBell /></span>
            <div className="hidden lg:block">
              <UserMenu />
            </div>
          </div>
        </header>

        {/* Admin mobile navigation drawer */}
        {role === "admin" ? (
          <AdminMobileNav open={mobileNavOpen} onOpenChange={setMobileNavOpen} />
        ) : null}

        {/* Page content */}
        <main
          id="main-content"
          className={cn(
            "flex-1 pt-4",
            role === "admin" ? "pb-8" : "pb-24",
            "lg:pb-8",
          )}
          tabIndex={-1}
          style={(role === "patient" || role === "pharmacist")
            ? {
                backgroundImage: `linear-gradient(rgba(255,255,255,0.2), rgba(255,255,255,0.2)), url('/${role === "patient" ? "patient-bg" : "pharmacist-bg"}.webp')`,
                backgroundSize: "cover",
                backgroundPosition: "center",
                backgroundAttachment: "fixed",
                backgroundRepeat: "no-repeat",
              }
            : undefined}
        >
          <Container size={size} className="focus:outline-none">
            {children ?? <Outlet />}
          </Container>
        </main>

        {/* Mobile bottom tab bar (patient & pharmacist only) */}
        {role !== "admin" ? (
          <nav
            aria-label={t("nav.primary")}
            className="fixed inset-x-0 bottom-0 z-sticky flex h-16 items-stretch border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
          >
            {ROLE_NAV[role].slice(0, 5).map((item) => (
              <MobileNavItem key={item.to} item={item} badge={badgeFor(item, unreadCount)} />
            ))}
          </nav>
        ) : null}
      </div>
    </div>
  );
}

/* ----------------------------------------------------- mobile nav item */

function MobileNavItem({
  item,
  badge,
}: {
  item: { labelKey: string; shortLabelKey?: string; to: string; icon: Parameters<typeof NavIcon>[0]["name"] };
  badge: number | null;
}) {
  const { t } = useI18n();
  const label = t(item.labelKey);
  // Cramped 5-tab bar (~64px per tab at 320px): prefer the short label when
  // the nav item provides one. The aria-label keeps the full string so
  // screen readers and the desktop sidebar are unaffected.
  const visibleLabel = item.shortLabelKey ? t(item.shortLabelKey) : label;

  return (
    <NavLink
      to={item.to}
      end={item.to === "/admin"}
      className={({ isActive }) =>
        cn(
          "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors duration-fast ease-standard",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isActive ? "text-primary" : "text-muted-foreground",
        )
      }
      aria-label={label}
    >
      {({ isActive }) => (
        <>
          <span
            aria-hidden
            className={cn(
              "absolute top-1 h-1 w-10 rounded-full bg-primary transition-all duration-normal ease-emphasized",
              isActive ? "opacity-100 scale-x-100" : "opacity-0 scale-x-0",
            )}
          />
          <span className="relative">
            <NavIcon name={item.icon} className="h-5 w-5" />
            {badge ? (
              <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-badge bg-danger px-1 text-[9px] font-semibold text-danger-foreground">
                {badge > 9 ? "9+" : badge}
              </span>
            ) : null}
          </span>
          <span className="max-w-full truncate whitespace-nowrap px-1">{visibleLabel}</span>
        </>
      )}
    </NavLink>
  );
}
