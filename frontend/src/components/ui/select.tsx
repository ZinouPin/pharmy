import { forwardRef, type SelectHTMLAttributes, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/cn";

export type SelectSize = "sm" | "md" | "lg";

const sizeClasses: Record<SelectSize, string> = {
  sm: "h-9 pl-3 pr-9 text-sm",
  md: "h-12 pl-4 pr-10 text-sm",
  lg: "h-14 pl-5 pr-11 text-base",
};

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  selectSize?: SelectSize;
  size?: SelectSize;
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
  /** Marks the field as valid/successful (green ring). Mutually exclusive with invalid. */
  valid?: boolean;
  /** Leading icon (recommended 16px). Reserves width + vertically centers. */
  startIcon?: ReactNode;
}

/**
 * Styled native <select> (Phase 9.5, B2). Replaces the hand-styled selects
 * scattered across the app (e.g. pharmacist feed status filter). Keeps the
 * native control for full a11y + mobile picker support; layers a chevron
 * adornment + token styling on top. The chevron is pointer-events-none so it
 * never swallows the click that opens the native dropdown.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, selectSize, size = "md", invalid, valid, startIcon, children, "aria-invalid": ariaInvalid, ...props },
  ref,
) {
  const sz = selectSize ?? size;

  return (
    <div className="relative inline-flex w-full items-center">
      {startIcon ? (
        <span
          className="pointer-events-none absolute left-3.5 flex items-center text-muted-foreground"
          aria-hidden
        >
          {startIcon}
        </span>
      ) : null}
      <select
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={cn(
          "w-full appearance-none rounded-input border border-input bg-card text-foreground outline-none transition-all duration-fast ease-standard shadow-sm",
          "hover:border-ring/50",
          "focus:border-ring focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
          "disabled:cursor-not-allowed disabled:border-input disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100",
          sizeClasses[sz],
          startIcon && "pl-11",
          invalid
            ? "border-danger bg-danger/[0.02] focus:border-danger focus:ring-danger"
            : valid
              ? "border-success bg-success/[0.02] focus:border-success focus:ring-success"
              : "",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className={cn(
          "pointer-events-none absolute right-3 flex items-center text-muted-foreground",
          sz === "lg" ? "h-5 w-5" : "h-4 w-4",
        )}
        aria-hidden
      />
    </div>
  );
});
