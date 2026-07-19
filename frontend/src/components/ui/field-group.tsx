import { type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { Field, type FieldProps } from "@/components/ui/field";

export interface FieldGroupProps {
  fields: Array<
    FieldProps & {
      /** The control to render inside this field. */
      control: ReactNode | ((args: { id: string; describedBy?: string; invalid: boolean; valid: boolean }) => ReactNode);
    }
  >;
  className?: string;
  /** Vertical rhythm between fields. */
  gap?: "tight" | "comfortable";
}

/**
 * Renders a vertical stack of <Field> blocks with consistent spacing. Useful
 * for dense forms (auth, profile) where every field follows the same pattern.
 * Each entry takes the full Field API plus `control` (the input element).
 */
export function FieldGroup({ fields, className, gap = "comfortable" }: FieldGroupProps) {
  return (
    <div className={cn("flex flex-col", gap === "tight" ? "gap-3" : "gap-4", className)}>
      {fields.map(({ control, ...field }) => (
        <Field key={field.label} {...field}>
          {control}
        </Field>
      ))}
    </div>
  );
}
