import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export type InputSize = "sm" | "md" | "lg";

const sizeClasses: Record<InputSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-10 px-3 text-sm",
  lg: "h-12 px-4 text-base",
};

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Optional adornment rendered inside the left of the field. */
  leftAdornment?: ReactNode;
  /** Optional adornment rendered inside the right of the field. */
  rightAdornment?: ReactNode;
  inputSize?: InputSize;
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    className,
    leftAdornment,
    rightAdornment,
    inputSize = "md",
    invalid,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    ...props
  },
  ref,
) {
  if (leftAdornment || rightAdornment) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-input border border-input bg-card px-3 transition-colors duration-fast ease-standard",
          "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
          invalid && "border-danger focus-within:ring-danger",
        )}
      >
        {leftAdornment ? (
          <span className="flex shrink-0 items-center text-muted-foreground" aria-hidden>
            {leftAdornment}
          </span>
        ) : null}
        <input
          ref={ref}
          aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
          aria-describedby={ariaDescribedBy}
          className={cn(
            "h-full w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground",
            className,
          )}
          {...props}
        />
        {rightAdornment ? (
          <span className="flex shrink-0 items-center text-muted-foreground" aria-hidden>
            {rightAdornment}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <input
      ref={ref}
      aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
      aria-describedby={ariaDescribedBy}
      className={cn(
        "w-full rounded-input border border-input bg-card text-foreground outline-none transition-colors duration-fast ease-standard",
        "placeholder:text-muted-foreground",
        "focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-50",
        sizeClasses[inputSize],
        invalid && "border-danger focus:ring-danger",
        className,
      )}
      {...props}
    />
  );
});
