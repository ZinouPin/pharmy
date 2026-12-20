import { type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface FormSectionProps {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * FormSection (Phase 9.5, B3) — a labelled group of form fields with consistent
 * vertical rhythm. Wraps a set of <Field/> controls under an optional heading.
 *
 * Standardizes the "section of a form" pattern (e.g. the registration form's
 * account / pharmacy / documents blocks) so every form has the same structure:
 * optional title → optional description → fields stack.
 */
export function FormSection({ title, description, children, className }: FormSectionProps) {
  return (
    <fieldset className={cn("flex flex-col gap-4", className)}>
      {title || description ? (
        <legend className="flex flex-col gap-1">
          {title ? (
            <span className="text-sm font-semibold text-foreground">{title}</span>
          ) : null}
          {description ? (
            <span className="text-sm text-muted-foreground">{description}</span>
          ) : null}
        </legend>
      ) : null}
      <div className="flex flex-col gap-4">{children}</div>
    </fieldset>
  );
}
