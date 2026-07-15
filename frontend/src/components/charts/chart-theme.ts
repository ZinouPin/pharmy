/**
 * Recharts theme (Phase 9.5, B4).
 *
 * Centralizes all Recharts styling so charts read from the same design tokens
 * as the rest of the UI and re-theme automatically on light/dark flip. The
 * values reference the CSS variables (resolved at render) rather than literal
 * colors, so a theme toggle re-colors every chart with zero JS.
 *
 * Use via the exported `chartConfig` / helper objects; do not hardcode chart
 * colors in individual chart components.
 */
import { chartTheme } from "@/lib/tokens";

/** Cartesian grid line color (subtle border). */
export const chartGridColor = chartTheme.grid;

/** Axis tick + axis-line color. */
export const chartAxisColor = chartTheme.axis;

/** Tooltip surface styling (matches the Popover token). */
export const chartTooltipStyle = {
  background: chartTheme.tooltipBg,
  border: `1px solid ${chartTheme.tooltipBorder}`,
  borderRadius: "10px",
  color: chartTheme.tooltipText,
  fontSize: "0.75rem",
  boxShadow: "var(--shadow-md)",
} as const;

/** Categorical series palette — brand-led, accessible. */
export const chartSeriesColors = chartTheme.series;

/** Axis tick typography. */
export const chartAxisTickStyle = {
  fill: chartTheme.axis,
  fontSize: "0.75rem",
} as const;

/**
 * Common CartesianGrid props so every chart grid looks identical.
 */
export const chartGridProps = {
  stroke: chartGridColor,
  strokeDasharray: "3 3",
  vertical: false,
} as const;

/**
 * The series color at a categorical index, cycling through the palette.
 */
export function seriesColor(index: number): string {
  return chartSeriesColors[index % chartSeriesColors.length]!;
}
