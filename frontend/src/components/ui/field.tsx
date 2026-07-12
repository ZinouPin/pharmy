import { type ReactNode, useId } from "react";

import { cn } from "@/lib/cn";
import { Label } from "@/components/ui/label";

/**
 * Field — composes a Label + control + helper/error text with correct aria
 * wiring. Use it to wrap any input for consistent accessible forms.
 *
 *   <Field label="Email" error={errors.email?.message}>
 *     <Input id="email" ... />
 *   </Field>
 */
export interface FieldProps {
  label: string;
  /** Optional "required" indicator (renders a *). */
  required?: boolean;
  /** Hint shown beneath the field when there is no error. */
  hint?: ReactNode;
  /** Error message; when present, overrides the hint and sets aria-invalid. */
  error?: ReactNode;
  /** The control element. Should forward id + aria-describedby. */
  children: (props: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}

export function Field({ label, required, hint, error, children, className }: FieldProps) {
  const autoId = useId();
  const id = `field-${autoId}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = Boolean(error);
  const describedBy = invalid ? errorId : hint ? hintId : undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="ml-0.5 text-danger" aria-hidden>
            *
          </span>
        ) : null}
      </Label>
      {children({ id, describedBy, invalid })}
      {invalid ? (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
