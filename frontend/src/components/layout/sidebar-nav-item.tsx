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
          "relative flex items-center gap-3.5 rounded-2xl px-4 py-3 text-[15px] font-medium transition-all duration-normal ease-standard select-none",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white",
          isActive
            ? "bg-primary-50 text-primary-700 shadow-[0_1px_2px_rgba(16,185,129,0.08)]"
            : "text-[#4B5563] hover:bg-muted/60 hover:text-foreground hover:-translate-y-[1px]",
        )
      }
    >
      {({ isActive }) => (
        <>
          {/* 3px accent bar on the left edge — animated visibility + scale */}
          <span
            aria-hidden
            className={cn(
              "absolute left-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-r-full bg-primary transition-all duration-normal ease-emphasized",
              isActive ? "opacity-100 scale-y-100" : "opacity-0 scale-y-0",
            )}
          />
          <NavIcon
            name={item.icon}
            className={cn(
              "h-[22px] w-[22px] shrink-0 transition-colors duration-fast",
              isActive ? "text-primary" : "",
            )}
            strokeWidth={1.75}
          />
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
