import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export type InputSize = "sm" | "md" | "lg";

const sizeClasses: Record<InputSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-12 px-4 text-sm",
  lg: "h-14 px-5 text-base",
};

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Visual size. Default "md" (44px tap target). */
  size?: InputSize;
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
  /** Marks the field as valid/successful (green ring). Mutually exclusive with invalid. */
  valid?: boolean;
  /** Shows a spinner in the end slot. Replaces endIcon while loading. */
  loading?: boolean;
  /** Leading icon (recommended 16px). Reserves width + vertically centers. */
  startIcon?: ReactNode;
  /** Trailing icon (recommended 16px). Decorative; hidden while loading. */
  endIcon?: ReactNode;
  /** Trailing interactive slot (e.g. a toggle button). NOT aria-hidden. */
  endSlot?: ReactNode;
  /** @deprecated Use startIcon. Kept for back-compat. */
  leftAdornment?: ReactNode;
  /** @deprecated Use endIcon. Kept for back-compat. */
  rightAdornment?: ReactNode;
  inputSize?: InputSize;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    className,
    size = "md",
    startIcon,
    endIcon,
    endSlot,
    leftAdornment,
    rightAdornment,
    inputSize,
    invalid,
    valid,
    loading = false,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    ...props
  },
  ref,
) {
  void inputSize;

  const left = startIcon ?? leftAdornment;
  const right = endIcon ?? rightAdornment;

  const sharedInput = (
    <input
      ref={ref}
      aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
      aria-describedby={ariaDescribedBy}
      className={cn(
        "w-full bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70",
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );

  if (left || right || loading || endSlot) {
    return (
      <div
        className={cn(
          "flex items-center gap-2.5 rounded-input border border-input bg-card px-4 text-sm shadow-sm transition-all duration-fast ease-standard",
          "hover:border-ring/50",
          "focus-within:border-ring focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
          invalid
            ? "border-danger bg-danger/[0.02] focus-within:border-danger focus-within:ring-danger"
            : valid
              ? "border-success bg-success/[0.02] focus-within:border-success focus-within:ring-success"
              : "",
          "disabled:cursor-not-allowed disabled:border-input disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100",
        )}
      >
        {left ? (
          <span className="flex shrink-0 items-center text-muted-foreground" aria-hidden>
            {left}
          </span>
        ) : null}
        {sharedInput}
        {loading ? (
          <span
            className="flex shrink-0 items-center text-muted-foreground"
            aria-hidden
            role="status"
          >
            <svg
              className="h-4 w-4 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
          </span>
        ) : right ? (
          <span className="flex shrink-0 items-center text-muted-foreground" aria-hidden>
            {right}
          </span>
        ) : null}
        {endSlot ? <span className="flex shrink-0 items-center">{endSlot}</span> : null}
      </div>
    );
  }

  return (
    <input
      ref={ref}
      aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
      aria-describedby={ariaDescribedBy}
      className={cn(
        "w-full rounded-input border border-input bg-card text-foreground outline-none transition-all duration-fast ease-standard shadow-sm",
        "placeholder:text-muted-foreground/70 hover:border-ring/50",
        "focus:border-ring focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
        "disabled:cursor-not-allowed disabled:border-input disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100",
        sizeClasses[size],
        invalid
          ? "border-danger bg-danger/[0.02] focus:border-danger focus:ring-danger"
          : valid
            ? "border-success bg-success/[0.02] focus:border-success focus:ring-success"
            : "",
        className,
      )}
      {...props}
    />
  );
});
