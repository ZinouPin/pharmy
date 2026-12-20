import { NavLink } from "react-router-dom";

import type { NavItem } from "@/lib/domain";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";
import { NavIcon } from "@/components/layout/nav-icon";

export interface SidebarNavItemProps {
  item: NavItem;
  badge: number | null;
}

export function SidebarNavItem({ item, badge }: SidebarNavItemProps) {
  const { t } = useI18n();

  return (
    <NavLink
      to={item.to}
      end={item.to === "/admin"}
      className={({ isActive }) =>
        cn(
          "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] transition-all duration-normal ease-standard select-none",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
          isActive
            ? "bg-gradient-to-r from-primary/15 to-primary/5 font-semibold text-primary-700 shadow-[0_1px_2px_rgba(16,185,129,0.08)]"
            : "font-medium text-muted-foreground hover:-translate-y-[1px] hover:bg-muted/60 hover:text-foreground",
        )
      }
    >
      {({ isActive }) => (
        <>
          {/* Accent bar on the inline-start edge — logical properties so it
              flips correctly in RTL. Animated visibility + scale. */}
          <span
            aria-hidden
            className={cn(
              "absolute start-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-e-full bg-primary transition-all duration-normal ease-emphasized",
              isActive ? "opacity-100 scale-y-100" : "opacity-0 scale-y-0",
            )}
          />
          <span
            aria-hidden
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors duration-fast",
              isActive ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted/70",
            )}
          >
            <NavIcon
              name={item.icon}
              className={cn(
                "h-5 w-5 transition-colors duration-fast",
                isActive ? "" : "text-muted-foreground",
              )}
              strokeWidth={isActive ? 2 : 1.75}
            />
          </span>
          <span className="flex-1 truncate">{t(item.labelKey)}</span>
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
