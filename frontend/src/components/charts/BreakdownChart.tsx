import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { cn } from "@/lib/cn";
import { chartTooltipStyle, seriesColor } from "./chart-theme";

export interface BreakdownDatum {
  name: string;
  value: number;
  /** Optional explicit color (CSS var string); falls back to the palette. */
  color?: string;
}

export interface BreakdownChartProps {
  data: BreakdownDatum[];
  /** Donut center label (big text). */
  centerLabel?: string;
  /** Donut center sub-label (small text). */
  centerSubLabel?: string;
  /** Height in px (default 220). */
  height?: number;
  className?: string;
  /** Accessible description for screen readers (chart is decorative). */
  ariaLabel?: string;
}

/**
 * BreakdownChart (Phase 9.5, B4) — a donut/pie chart for part-to-whole data.
 *
 * Used by the pharmacist analytics (YES/NO/fulfilled breakdown) and the
 * patient/admin dashboards (request-status breakdown). All colors come from the
 * chart theme (design tokens), so the chart re-themes on light/dark flip. The
 * chart is marked aria-hidden with a table/summary provided by the caller for
 * screen readers (Recharts SVGs are not accessibility-friendly out of the box).
 */
export function BreakdownChart({
  data,
  centerLabel,
  centerSubLabel,
  height = 220,
  className,
  ariaLabel = "Breakdown chart",
}: BreakdownChartProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);

  return (
    <div className={cn("relative", className)} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={height}>
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="62%"
            outerRadius="92%"
            paddingAngle={data.length > 1 ? 2 : 0}
            stroke="none"
          >
            {data.map((entry, index) => (
              <Cell key={entry.name} fill={entry.color ?? seriesColor(index)} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={chartTooltipStyle}
            formatter={(value) => [String(value), ""]}
            labelStyle={{ display: "none" }}
          />
        </PieChart>
      </ResponsiveContainer>
      {centerLabel || centerSubLabel ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          {centerLabel ? (
            <span className="text-2xl font-bold tabular-nums text-foreground">{centerLabel}</span>
          ) : null}
          {centerSubLabel ? (
            <span className="text-xs text-muted-foreground">{centerSubLabel}</span>
          ) : null}
        </div>
      ) : null}
      <span className="sr-only">
        {data.map((d) => `${d.name}: ${d.value}`).join(", ")}
        {total ? `. Total: ${total}` : ""}
      </span>
    </div>
  );
}
