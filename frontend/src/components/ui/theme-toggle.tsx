import { Moon, Sun } from "lucide-react";

import { cn } from "@/lib/cn";
import { useTheme } from "@/theme";
import { useI18n } from "@/i18n";

/**
 * ThemeToggle — icon button that flips light/dark (Phase 9.5, D2).
 *
 * Accessible name switches with the active theme ("Switch to dark/light"). The
 * icon crossfades via opacity so the swap reads as a micro-interaction rather
 * than a hard jump. Honors `prefers-reduced-motion` through the global CSS reset.
 */
export interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const themeLabel = t(isDark ? "common.switchToLight" : "common.switchToDark");

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={themeLabel}
      title={themeLabel}
      className={cn(
        "relative inline-flex h-9 w-9 items-center justify-center rounded-button text-muted-foreground transition-colors",
        "hover:bg-muted hover:text-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      {/* Both icons stacked; the active one is opaque. */}
      <Sun
        className={cn(
          "absolute h-[18px] w-[18px] transition-all duration-normal ease-standard",
          isDark ? "scale-0 opacity-0" : "scale-100 opacity-100",
        )}
        aria-hidden
      />
      <Moon
        className={cn(
          "absolute h-[18px] w-[18px] transition-all duration-normal ease-standard",
          isDark ? "scale-100 opacity-100" : "scale-0 opacity-0",
        )}
        aria-hidden
      />
    </button>
  );
}
