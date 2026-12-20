/**
 * Charts (Phase 9.5, B4) — Recharts wrappers themed from the centralized design
 * tokens. Import from here: `import { chartTooltipStyle } from "@/components/charts";`
 *
 * Phase P1 (perf): the `AcceptanceGauge` and `BreakdownChart` wrappers that
 * previously lived here had zero consumers and were deleted. The chart-theme
 * tokens remain because `components/admin/LineChart.tsx` imports them.
 */
export * from "./chart-theme";
