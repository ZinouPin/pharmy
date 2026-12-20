import { forwardRef, type InputHTMLAttributes } from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/cn";

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
}

/**
 * Checkbox (Phase 9.5, B2) — dependency-free, built on a native checkbox for
 * full a11y (focus, keyboard, form participation). The visible box + check are
 * rendered via peer-checked; the input itself is visually hidden but reachable.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { className, invalid, disabled, ...props },
  ref,
) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <input
        ref={ref}
        type="checkbox"
        disabled={disabled}
        aria-invalid={invalid ? true : undefined}
        className={cn(
          "peer absolute inset-0 z-base m-0 h-6 w-6 cursor-pointer appearance-none rounded-button opacity-0",
          "disabled:cursor-not-allowed",
        )}
        {...props}
      />
      {/* The box is a sibling of the peer input (so peer-checked applies).
          The nested check icon reacts via the box's peer-checked state. */}
      <span
        aria-hidden
        className={cn(
          "flex h-6 w-6 items-center justify-center rounded-button border-2 border-muted-foreground/50 bg-card shadow-sm transition-colors duration-fast ease-standard",
          "peer-checked:border-primary peer-checked:bg-primary peer-checked:shadow-none",
          "peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background",
          // Show the check when the peer input is checked.
          "[&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100",
          invalid && "border-danger",
          disabled && "opacity-50",
        )}
      >
        <Check className="h-4 w-4 text-primary-foreground" strokeWidth={3} />
      </span>
    </span>
  );
});
