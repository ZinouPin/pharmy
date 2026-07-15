import { type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import { SectionHeader } from "./SectionHeader";

export interface AnalyticsCardProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Inner padding override (default p-5). */
  bodyClassName?: string;
}

/**
 * AnalyticsCard (Phase 9.5, B3) — a titled card container for charts/panels.
 *
 * Standardizes the "chart card" scaffold (header row + body) so the analytics
 * and dashboard pages compose these instead of wrapping a <Card> + re-typing a
 * header. The body defaults to p-5; charts override via bodyClassName.
 */
export function AnalyticsCard({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: AnalyticsCardProps) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <div className="flex flex-col gap-3 p-5 pb-0">
        <SectionHeader title={title} description={description} actions={actions} />
      </div>
      <div className={cn("flex-1 p-5", bodyClassName)}>{children}</div>
    </Card>
  );
}
