import { RadialBar, RadialBarChart, PolarAngleAxis, ResponsiveContainer } from "recharts";

import { cn } from "@/lib/cn";
import { chartTheme } from "@/lib/tokens";

export interface AcceptanceGaugeProps {
  /** Ratio in [0, 1]. */
  value: number;
  /** Big label shown in the center (e.g. "37%"). */
  label?: string;
  /** Small caption under the label. */
  caption?: string;
  height?: number;
  className?: string;
  /** Accessible description. */
  ariaLabel?: string;
}

/**
 * AcceptanceGauge (Phase 9.5, B4) — a single-value radial gauge (0–100%).
 *
 * Visualizes the pharmacist's acceptance rate (or any ratio) as a filled arc.
 * The arc color is the brand primary; the gauge is read-only (no tooltip). A
 * screen-reader summary is provided alongside the visual.
 */
export function AcceptanceGauge({
  value,
  label,
  caption,
  height = 200,
  className,
  ariaLabel = "Acceptance rate gauge",
}: AcceptanceGaugeProps) {
  const clamped = Math.max(0, Math.min(1, value));
  const pct = Math.round(clamped * 100);
  const data = [{ name: "rate", value: pct, fill: chartTheme.cssVars.primary }];

  return (
    <div className={cn("relative", className)} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={height}>
        <RadialBarChart
          innerRadius="72%"
          outerRadius="100%"
          data={data}
          startAngle={90}
          endAngle={-270}
        >
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
          <RadialBar background={{ fill: chartTheme.cssVars.muted }} dataKey="value" cornerRadius={10} />
        </RadialBarChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        {label ? (
          <span className="text-3xl font-bold tabular-nums text-foreground">{label}</span>
        ) : null}
        {caption ? (
          <span className="text-xs text-muted-foreground">{caption}</span>
        ) : null}
      </div>
      <span className="sr-only">{ariaLabel}: {pct}%</span>
    </div>
  );
}
