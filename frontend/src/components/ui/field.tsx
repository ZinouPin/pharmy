import { type ReactNode, useId } from "react";
import { AlertCircle, Check } from "lucide-react";

import { cn } from "@/lib/cn";
import { Label } from "@/components/ui/label";

export interface FieldRenderArgs {
  id: string;
  describedBy?: string;
  invalid: boolean;
  valid: boolean;
}

export interface FieldProps {
  label: string;
  /** Renders a required "*" indicator. */
  required?: boolean;
  /** Renders an "(optional)" hint when the field is not required. */
  optional?: boolean;
  /** Hint shown beneath the field when there is no error/success. */
  hint?: ReactNode;
  /** Error message; when present, overrides the hint and sets aria-invalid. */
  error?: ReactNode;
  /** Success message; when present, shown with a success style + check icon. */
  success?: ReactNode;
  /**
   * Control element. Two accepted forms:
   *  - render-prop: `(args) => <Input id={args.id} aria-describedby={args.describedBy} invalid={args.invalid} />`
   *  - plain element: a single ReactNode that already forwards `id`/`aria-describedby`
   *    (e.g. when the control is self-managed). The label still points at `autoId`.
   */
  children: ReactNode | ((args: FieldRenderArgs) => ReactNode);
  className?: string;
  /** Visual density. "tight" reduces vertical rhythm for compact forms. */
  density?: "comfortable" | "tight";
}

export function Field({
  label,
  required,
  optional,
  hint,
  error,
  success,
  children,
  className,
  density = "comfortable",
}: FieldProps) {
  const autoId = useId();
  const id = `field-${autoId}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const successId = `${id}-success`;
  const invalid = Boolean(error);
  const valid = Boolean(success) && !invalid;
  const describedBy = invalid
    ? errorId
    : valid
      ? successId
      : hint
        ? hintId
        : undefined;

  return (
    <div className={cn("flex flex-col", density === "tight" ? "gap-1" : "gap-1.5", className)}>
      <Label htmlFor={id} className={density === "tight" ? "text-xs" : "text-sm"}>
        {label}
        {required ? (
          <span className="ml-0.5 text-danger" aria-hidden>
            *
          </span>
        ) : optional ? (
          <span className="ml-1 text-xs font-normal text-muted-foreground" aria-hidden>
            (optional)
          </span>
        ) : null}
      </Label>
      {typeof children === "function"
        ? children({ id, describedBy, invalid, valid })
        : children}
      {invalid ? (
        <p id={errorId} role="alert" className="flex items-center gap-1 text-xs font-medium text-danger">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : valid ? (
        <p id={successId} className="flex items-center gap-1 text-xs font-medium text-success">
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {success}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
