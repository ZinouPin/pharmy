import { forwardRef, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/cn";

export type SelectSize = "sm" | "md" | "lg";

const sizeClasses: Record<SelectSize, string> = {
  sm: "h-9 pl-3 pr-9 text-sm",
  md: "h-10 pl-3 pr-9 text-sm",
  lg: "h-12 pl-4 pr-10 text-base",
};

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  selectSize?: SelectSize;
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
}

/**
 * Styled native <select> (Phase 9.5, B2). Replaces the hand-styled selects
 * scattered across the app (e.g. pharmacist feed status filter). Keeps the
 * native control for full a11y + mobile picker support; layers a chevron
 * adornment + token styling on top. The chevron is pointer-events-none so it
 * never swallows the click that opens the native dropdown.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, selectSize = "md", invalid, children, "aria-invalid": ariaInvalid, ...props },
  ref,
) {
  return (
    <div className="relative inline-flex w-full items-center">
      <select
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={cn(
          "w-full appearance-none rounded-input border border-input bg-card text-foreground outline-none transition-colors duration-fast ease-standard",
          "focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          sizeClasses[selectSize],
          invalid && "border-danger focus:ring-danger",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
});
