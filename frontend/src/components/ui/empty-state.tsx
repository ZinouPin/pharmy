import { type ComponentType, type ReactNode } from "react";
import type { LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";

export interface EmptyStateProps {
  /** Lucide icon component, e.g. Inbox. */
  icon?: ComponentType<LucideProps>;
  title: string;
  description?: ReactNode;
  /** Optional call-to-action rendered below the text. */
  action?: ReactNode;
  className?: string;
}

/** Friendly placeholder for empty lists / first-run states. */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-card border border-dashed border-border bg-card/50 px-6 py-12 text-center",
        className,
      )}
    >
      {Icon ? (
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-primary">
          <Icon className="h-6 w-6" aria-hidden />
        </span>
      ) : null}
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        {description ? (
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
