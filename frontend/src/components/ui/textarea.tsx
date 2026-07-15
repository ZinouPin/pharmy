import { forwardRef, type TextareaHTMLAttributes } from "react";

import { cn } from "@/lib/cn";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Marks the field as invalid (drives aria + styling). */
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, invalid, "aria-invalid": ariaInvalid, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        aria-invalid={ariaInvalid ?? (invalid ? true : undefined)}
        className={cn(
          "w-full rounded-input border border-input bg-card px-3 py-2 text-sm text-foreground outline-none transition-colors duration-fast ease-standard",
          "placeholder:text-muted-foreground",
          "focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "min-h-[88px] resize-y",
          invalid && "border-danger focus:ring-danger",
          className,
        )}
        {...props}
      />
    );
  },
);
