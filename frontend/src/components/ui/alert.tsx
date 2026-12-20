import { type ComponentType, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import type { LucideProps } from "lucide-react";
import { Info, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";

import { cn } from "@/lib/cn";

const alertVariants = cva(
  "relative flex w-full gap-3 rounded-card border p-4 text-sm transition-colors",
  {
    variants: {
      tone: {
        info: "border-info/30 bg-info/5 text-foreground [&_svg]:text-info",
        success: "border-success/30 bg-success/5 text-foreground [&_svg]:text-success",
        warning: "border-warning/30 bg-warning/5 text-foreground [&_svg]:text-warning",
        danger: "border-danger/30 bg-danger/5 text-foreground [&_svg]:text-danger",
      },
    },
    defaultVariants: { tone: "info" },
  },
);

const iconForTone: Record<string, ComponentType<LucideProps>> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
};

export interface AlertProps extends VariantProps<typeof alertVariants> {
  title?: ReactNode;
  children?: ReactNode;
  /** Override the default icon (default depends on tone). */
  icon?: ComponentType<LucideProps>;
  /** Hide the icon entirely. */
  hideIcon?: boolean;
  /** Optional right-aligned action (dismiss button, link, etc.). */
  action?: ReactNode;
  className?: string;
}

/**
 * Alert (Phase 9.5, B2) — inline callout for contextual messages. Consolidates
 * the scattered inline alert/error divs. `role="alert"` for danger (announced
 * immediately); other tones use `role="status"` (polite).
 */
export function Alert({
  tone = "info",
  title,
  children,
  icon,
  hideIcon = false,
  action,
  className,
}: AlertProps) {
  const Icon = icon ?? iconForTone[tone ?? "info"];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(alertVariants({ tone }), className)}
    >
      {!hideIcon && Icon ? (
        <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      ) : null}
      <div className="flex flex-1 flex-col gap-1">
        {title ? <p className="font-semibold leading-tight">{title}</p> : null}
        {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
