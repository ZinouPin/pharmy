import { type HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

export interface SeparatorProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: "horizontal" | "vertical";
  /** Use a subtler, lower-contrast divider. */
  subtle?: boolean;
}

/**
 * Separator (Phase 9.5, B2) — thin divider line. Replaces inline `h-px bg-border`
 * / `w-px bg-border` spans scattered across menus and sections. Uses role=
 * "separator" with aria-orientation for a11y.
 */
export function Separator({
  orientation = "horizontal",
  subtle = false,
  className,
  ...props
}: SeparatorProps) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={cn(
        "shrink-0 bg-border",
        subtle && "opacity-50",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      )}
      {...props}
    />
  );
}
