/**
 * Recharts LineChart wrapper for the admin operations dashboard.
 *
 * Mirrors the visual style of the existing `AcceptanceGauge` and
 * `BreakdownChart` (see `components/charts/chart-theme.ts`) so the
 * dashboard's charts blend with the rest of the platform.
 *
 * Renders one or more series on a shared X axis. The X axis is a
 * day label (ISO date string); the Y axis is a count. The legend is
 * only rendered when there are 2+ series.
 */
import { useMemo } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useI18n } from "@/i18n";
import {
  chartAxisTickStyle,
  chartGridProps,
  chartSeriesColors,
  chartTooltipStyle,
  seriesColor,
} from "@/components/charts/chart-theme";

export interface LineChartSeries {
  key: string;
  label: string;
  dataKey: string;
  color?: string;
  /** Optional Y-axis-id when the chart has multiple Y scales. */
  yAxisId?: string;
}

export interface LineChartProps {
  /** Row shape: { day: string, [dataKey: string]: number, ... } */
  data: Array<Record<string, unknown>>;
  series: LineChartSeries[];
  xKey: string;
  height?: number;
  ariaLabel?: string;
  /** Optional formatter for the X tick label. */
  xFormatter?: (value: string) => string;
  className?: string;
}

export function AdminLineChart({
  data,
  series,
  xKey,
  height = 220,
  ariaLabel,
  xFormatter,
  className,
}: LineChartProps) {
  const { t } = useI18n();
  const resolvedLabel = ariaLabel ?? t("admin.operations.lineChart");
  const sortedData = useMemo(
    () =>
      [...data].sort((a, b) => String(a[xKey]).localeCompare(String(b[xKey]))),
    [data, xKey],
  );

  const summary = useMemo(() => {
    const parts: string[] = [];
    for (const s of series) {
      const total = data.reduce((acc, row) => {
        const v = row[s.dataKey];
        return acc + (typeof v === "number" ? v : 0);
      }, 0);
      parts.push(`${s.label}: ${total}`);
    }
    return parts.join(", ");
  }, [data, series]);

  return (
    <div
      role="img"
      aria-label={resolvedLabel}
      className={className}
      style={{ width: "100%", height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={sortedData}
          margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
        >
          <CartesianGrid {...chartGridProps} />
          <XAxis
            dataKey={xKey}
            tick={chartAxisTickStyle}
            tickFormatter={xFormatter}
          />
          <YAxis
            tick={chartAxisTickStyle}
            allowDecimals={false}
          />
          <Tooltip contentStyle={chartTooltipStyle} />
          {series.length > 1 ? <Legend /> : null}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.dataKey}
              name={s.label}
              stroke={s.color ?? chartSeriesColors[i % chartSeriesColors.length] ?? seriesColor(i)}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <span className="sr-only">{summary}</span>
    </div>
  );
}
