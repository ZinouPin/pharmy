import { type ComponentType, type ReactNode } from "react";
import type { LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";
import { Card, CardContent } from "@/components/ui/card";

export type StatTone = "primary" | "info" | "success" | "warning" | "danger" | "neutral";

const toneClasses: Record<StatTone, { icon: string; ring: string }> = {
  primary: { icon: "text-primary", ring: "bg-primary-50" },
  info: { icon: "text-info", ring: "bg-info/10" },
  success: { icon: "text-success", ring: "bg-success/10" },
  warning: { icon: "text-warning", ring: "bg-warning/15" },
  danger: { icon: "text-danger", ring: "bg-danger/10" },
  neutral: { icon: "text-muted-foreground", ring: "bg-muted" },
};

export interface StatCardProps {
  /** Short label, e.g. "Total responses". */
  label: ReactNode;
  /** The big number/string value. */
  value: ReactNode;
  /** Lucide icon component. */
  icon?: ComponentType<LucideProps>;
  tone?: StatTone;
  /** Optional helper text shown under the label (sr-only by default). */
  help?: ReactNode;
  /** Show help visibly instead of screen-reader-only. */
  showHelp?: boolean;
  /** Optional trend indicator node (e.g. "+12% vs last week"). */
  trend?: ReactNode;
  className?: string;
}

/**
 * StatCard (Phase 9.5, B3) — a single KPI card.
 *
 * Extracts the repeated KPI pattern that was hand-rolled in
 * `pharmacist-analytics.tsx` (icon chip + big tabular number + uppercase label)
 * so dashboards compose a row of these instead of re-typing the markup.
 */
export function StatCard({
  label,
  value,
  icon: Icon,
  tone = "primary",
  help,
  showHelp = false,
  trend,
  className,
}: StatCardProps) {
  const t = toneClasses[tone];
  return (
    <Card className={className}>
      <CardContent className="flex flex-col gap-2 p-4">
        {Icon ? (
          <span className={cn("flex h-9 w-9 items-center justify-center rounded-button", t.ring)}>
            <Icon className={cn("h-4 w-4", t.icon)} aria-hidden />
          </span>
        ) : null}
        <span className="text-2xl font-bold tabular-nums leading-none sm:text-3xl">
          {value}
        </span>
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        {help ? (
          showHelp ? (
            <span className="text-xs text-muted-foreground">{help}</span>
          ) : (
            <span className="sr-only">{help}</span>
          )
        ) : null}
        {trend ? <span className="text-xs font-medium text-muted-foreground">{trend}</span> : null}
      </CardContent>
    </Card>
  );
}
