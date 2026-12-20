import { type ComponentType, type ReactNode } from "react";
import { AlertTriangle, type LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";

export interface ErrorStateProps {
  /** Optional request id for support correlation. */
  requestId?: string;
  title?: string;
  description?: ReactNode;
  /** Optional retry affordance. */
  action?: ReactNode;
  icon?: ComponentType<LucideProps>;
  className?: string;
}

/** Inline error block for failed queries/mutations. Role=alert so it is
 *  announced to assistive tech on appearance. */
export function ErrorState({
  requestId,
  title = "Something went wrong",
  description = "We couldn’t complete that. Please try again.",
  action,
  icon: Icon = AlertTriangle,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-card border border-danger/30 bg-danger/5 px-6 py-12 text-center",
        className,
      )}
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-danger/10 text-danger">
        <Icon className="h-6 w-6" aria-hidden />
      </span>
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
      {requestId ? (
        <p className="font-mono text-xs text-muted-foreground">Request ID: {requestId}</p>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
