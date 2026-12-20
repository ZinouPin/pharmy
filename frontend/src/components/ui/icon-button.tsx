import { forwardRef, type ButtonHTMLAttributes } from "react";

import { cn } from "@/lib/cn";

export type IconButtonSize = "sm" | "md" | "lg";

const sizeClasses: Record<IconButtonSize, string> = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
  lg: "h-10 w-10",
};

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual size. Default "md". */
  size?: IconButtonSize;
  /** Accessible label — required for icon-only buttons. */
  "aria-label": string;
}

/**
 * Square icon button used for inline controls (password show/hide, dropdown
 * triggers, clear buttons). Keyboard-reachable, focus-visible ring, ghost
 * hover. Mirrors the Button ghost aesthetic but stays square.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton({ className, size = "md", type = "button", children, ...props }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex items-center justify-center rounded-input text-muted-foreground transition-all duration-fast ease-standard",
          "hover:bg-muted/60 hover:text-foreground",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          "active:scale-95 disabled:pointer-events-none disabled:opacity-50",
          sizeClasses[size],
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
