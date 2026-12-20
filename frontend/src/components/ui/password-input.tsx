import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

import { cn } from "@/lib/cn";
import { Input, type InputSize } from "@/components/ui/input";
import { IconButton } from "@/components/ui/icon-button";

export interface PasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  /** Show the visibility toggle button. Default true. */
  showToggle?: boolean;
  /** Controlled visibility. */
  visible?: boolean;
  /** Called when the user toggles visibility. */
  onVisibleChange?: (visible: boolean) => void;
  /** Initial visibility when uncontrolled. Default false. */
  defaultVisible?: boolean;
  /** Visual size. Default "md". */
  size?: InputSize;
  /** Marks the field as invalid. */
  invalid?: boolean;
  /** Marks the field as valid. */
  valid?: boolean;
  /** Trailing icon shown before the toggle (e.g. a check when valid). */
  endIcon?: ReactNode;
  /** Aria-label for the show-password button. Default "Show password". */
  showLabel?: string;
  /** Aria-label for the hide-password button. Default "Hide password". */
  hideLabel?: string;
}

/**
 * Password field with an accessible show/hide toggle. Composes `Input` so it
 * inherits all styling + states. The toggle is a real <button> (Tab-reachable,
 * Enter/Space-activatable) with a focus-visible ring; its aria-label flips
 * between "Show password" / "Hide password" so screen-reader users get context.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    {
      className,
      showToggle = true,
      visible,
      onVisibleChange,
      defaultVisible = false,
      size = "md",
      invalid,
      valid,
      endIcon,
      showLabel = "Show password",
      hideLabel = "Hide password",
      disabled,
      "aria-describedby": ariaDescribedBy,
      ...props
    },
    ref,
  ) {
    const [internalVisible, setInternalVisible] = useState(defaultVisible);
    const isControlled = visible !== undefined;
    const isVisible = isControlled ? visible : internalVisible;

    const toggle = () => {
      const next = !isVisible;
      if (!isControlled) setInternalVisible(next);
      onVisibleChange?.(next);
    };

    const toggleButton = showToggle ? (
      <IconButton
        type="button"
        size="sm"
        aria-label={isVisible ? hideLabel : showLabel}
        onClick={toggle}
        disabled={disabled}
      >
        {isVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </IconButton>
    ) : null;

    return (
      <Input
        ref={ref}
        type={isVisible ? "text" : "password"}
        size={size}
        invalid={invalid}
        valid={valid}
        disabled={disabled}
        aria-describedby={ariaDescribedBy}
        className={cn("pr-1", className)}
        endIcon={endIcon}
        endSlot={toggleButton}
        {...props}
      />
    );
  },
);
