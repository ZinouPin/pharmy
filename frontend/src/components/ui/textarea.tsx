import { forwardRef, type TextareaHTMLAttributes } from "react";

import { cn } from "@/lib/cn";

export type TextareaSize = "sm" | "md" | "lg";

const sizeClasses: Record<TextareaSize, string> = {
  sm: "px-3 text-sm",
  md: "px-4 text-sm",
  lg: "px-5 text-base",
};

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Visual size. Default "md". */
  size?: TextareaSize;
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
  /** Marks the field as valid/successful (green ring). Mutually exclusive with invalid. */
  valid?: boolean;
  /** Leading icon (recommended 16px). Reserves width + vertically centers. */
  startIcon?: React.ReactNode;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, size = "md", invalid, valid, startIcon, "aria-invalid": ariaInvalid, ...props }, ref) {
    const shared = (
      <textarea
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={cn(
          "w-full flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/70 resize-y min-h-[88px] py-2.5",
          sizeClasses[size],
          className,
        )}
        {...props}
      />
    );

    if (startIcon) {
      return (
        <div
        className={cn(
          "flex items-start gap-2.5 rounded-input border border-input bg-card px-3.5 py-2.5 shadow-sm transition-all duration-fast ease-standard",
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
          <span className="flex shrink-0 items-center pt-0.5 text-muted-foreground" aria-hidden>
            {startIcon}
          </span>
          {shared}
        </div>
      );
    }

    return (
      <textarea
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={cn(
          "w-full rounded-input border border-input bg-card py-2.5 text-foreground outline-none transition-all duration-fast ease-standard shadow-sm",
          "placeholder:text-muted-foreground/70 hover:border-ring/50",
          "focus:border-ring focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
          "disabled:cursor-not-allowed disabled:border-input disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100",
          "min-h-[88px] resize-y",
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
  },
);
