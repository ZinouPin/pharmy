import { type ComponentType } from "react";
import type { LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import type { StatTone } from "./StatCard";

const toneClasses: Record<StatTone, { icon: string; ring: string; accent: string }> = {
  primary: { icon: "text-primary", ring: "bg-primary-50", accent: "from-primary/10" },
  info: { icon: "text-info", ring: "bg-info/10", accent: "from-info/10" },
  success: { icon: "text-success", ring: "bg-success/10", accent: "from-success/10" },
  warning: { icon: "text-warning", ring: "bg-warning/15", accent: "from-warning/10" },
  danger: { icon: "text-danger", ring: "bg-danger/10", accent: "from-danger/10" },
  neutral: { icon: "text-muted-foreground", ring: "bg-muted", accent: "from-muted" },
};

export interface DashboardStatCardProps {
  label: string;
  value: string | number;
  icon?: ComponentType<LucideProps>;
  tone?: StatTone;
  /** Optional trend pill, e.g. "+12%". */
  delta?: string;
  /** Whether the delta is positive (green) or negative (red). */
  deltaDirection?: "up" | "down" | "neutral";
  className?: string;
}

/**
 * DashboardStatCard (Phase 9.5, B3) — a larger, hero KPI card for the top of
 * dashboards (admin/patient). Distinct from <StatCard> (compact, used in
 * analytics rows): this has a subtle accent gradient, a larger value, and an
 * optional trend delta.
 */
export function DashboardStatCard({
  label,
  value,
  icon: Icon,
  tone = "primary",
  delta,
  deltaDirection = "neutral",
  className,
}: DashboardStatCardProps) {
  const t = toneClasses[tone];
  return (
    <Card className={cn("relative overflow-hidden", className)}>
      {/* Subtle tone-tinted accent in the corner. */}
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br to-transparent blur-2xl",
          t.accent,
        )}
      />
      <div className="relative flex items-start justify-between p-5">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </span>
          <span className="text-3xl font-bold tabular-nums leading-tight text-foreground">
            {value}
          </span>
          {delta ? (
            <span
              className={cn(
                "text-xs font-semibold",
                deltaDirection === "up" && "text-success",
                deltaDirection === "down" && "text-danger",
                deltaDirection === "neutral" && "text-muted-foreground",
              )}
            >
              {delta}
            </span>
          ) : null}
        </div>
        {Icon ? (
          <span className={cn("flex h-10 w-10 items-center justify-center rounded-card", t.ring)}>
            <Icon className={cn("h-5 w-5", t.icon)} aria-hidden />
          </span>
        ) : null}
      </div>
    </Card>
  );
}
