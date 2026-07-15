import { forwardRef } from "react";

import { cn } from "@/lib/cn";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Optional accessible label (prefer a visible <Label> alongside). */
  "aria-label"?: string;
  className?: string;
  id?: string;
  name?: string;
  value?: string;
}

/**
 * Switch (Phase 9.5, B2) — dependency-free toggle built on a native checkbox
 * (keeps full a11y: role/aria via the visually-hidden input + sr label, space
 * to toggle, focus-visible ring). We avoid adding @radix-ui/react-switch to
 * keep the bundle lean; the visual thumb is rendered via peer-checked.
 */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch(
  { checked, defaultChecked, onCheckedChange, disabled, className, id, name, value, ...props },
  ref,
) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        id={id}
        name={name}
        value={value}
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
        className={cn(
          "peer absolute inset-0 z-base h-full w-full cursor-pointer appearance-none",
          "opacity-0 disabled:cursor-not-allowed",
          // Focus ring on the visible track, not the invisible input.
          "focus-visible:outline-none focus-visible:[&+span]:ring-2 focus-visible:[&+span]:ring-ring focus-visible:[&+span]:ring-offset-2 focus-visible:[&+span]:ring-offset-background",
        )}
        {...props}
      />
      <span
        aria-hidden
        className={cn(
          "flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-badge border-2 border-transparent bg-muted transition-colors duration-fast ease-standard",
          "peer-checked:bg-primary peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        )}
      >
        <span
          className={cn(
            "pointer-events-none block h-5 w-5 translate-x-0 rounded-badge bg-card shadow-sm transition-transform duration-fast ease-standard",
            "peer-checked:translate-x-5",
          )}
        />
      </span>
    </span>
  );
});
