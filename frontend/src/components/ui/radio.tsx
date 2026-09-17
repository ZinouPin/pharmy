import { forwardRef, type InputHTMLAttributes } from "react";

import { cn } from "@/lib/cn";

export interface RadioProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
}

/**
 * Radio (Phase 9.5, B2) — dependency-free, built on a native radio for full
 * a11y (focus, keyboard arrow nav, form participation). The visible disc is
 * rendered via peer-checked.
 */
export const Radio = forwardRef<HTMLInputElement, RadioProps>(function Radio(
  { className, invalid, disabled, ...props },
  ref,
) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <input
        ref={ref}
        type="radio"
        disabled={disabled}
        aria-invalid={invalid ? true : undefined}
        className={cn(
          "peer absolute inset-0 z-base m-0 h-5 w-5 cursor-pointer appearance-none rounded-badge opacity-0",
          "disabled:cursor-not-allowed",
        )}
        {...props}
      />
      <span
        aria-hidden
        className={cn(
          "flex h-5 w-5 items-center justify-center rounded-badge border-2 border-muted-foreground/50 bg-card shadow-sm transition-colors duration-fast ease-standard",
          "peer-checked:border-primary",
          "peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background",
          // Inner dot, shown only when the peer is checked.
          "[&>span]:opacity-0 peer-checked:[&>span]:opacity-100",
          invalid && "border-danger",
          disabled && "opacity-50",
        )}
      >
        <span className="h-2.5 w-2.5 rounded-badge bg-primary transition-opacity duration-fast" />
      </span>
    </span>
  );
});
