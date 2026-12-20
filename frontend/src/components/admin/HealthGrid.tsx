/**
 * System Health card row for the top of the operations dashboard.
 *
 * Composes the 8 cards returned by `GET /admin/operations/health`
 * into a single responsive grid. One card per check; the tone (=
 * Tailwind background ring + icon colour) is derived from the
 * backend's `HealthStatus` literal.
 *
 * Per AGENTS.md, the health values are derived from the in-process
 * Prometheus registry + the existing health_service. The frontend
 * just renders them.
 */
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  HardDrive,
  HelpCircle,
  Server,
  type LucideIcon,
  XCircle,
} from "lucide-react";

import { useI18n } from "@/i18n";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import type { HealthCard as HealthCardData, HealthStatus } from "@/types/domain";

const STATUS_TONE: Record<
  HealthStatus,
  {
    icon: LucideIcon;
    ring: string;
    text: string;
    bg: string;
  }
> = {
  healthy: {
    icon: CheckCircle2,
    ring: "bg-success/15",
    text: "text-success",
    bg: "border-success/30",
  },
  warning: {
    icon: AlertTriangle,
    ring: "bg-warning/15",
    text: "text-warning",
    bg: "border-warning/30",
  },
  critical: {
    icon: XCircle,
    ring: "bg-danger/15",
    text: "text-danger",
    bg: "border-danger/30",
  },
  unknown: {
    icon: HelpCircle,
    ring: "bg-muted",
    text: "text-muted-foreground",
    bg: "border-border",
  },
  disabled: {
    icon: Eye,
    ring: "bg-muted",
    text: "text-muted-foreground",
    bg: "border-border",
  },
  not_applicable: {
    icon: HelpCircle,
    ring: "bg-muted",
    text: "text-muted-foreground",
    bg: "border-border",
  },
};

const ICON_BY_KEY: Record<string, LucideIcon> = {
  api: Server,
  database: Database,
  cache: Cpu,
  ocr: Eye,
  ai: Bot,
  notifications: Activity,
  storage: HardDrive,
  scheduler: Activity,
};

export interface HealthGridProps {
  cards: HealthCardData[];
  className?: string;
}

const STATUS_LABEL_KEY: Record<string, string> = {
  healthy: "ok",
  ok: "ok",
  serving: "serving",
  not_configured: "notConfigured",
  not_applicable: "notApplicable",
  disabled: "disabled",
  loop_captured: "loopCaptured",
};

export function HealthGrid({ cards, className }: HealthGridProps) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4",
        className,
      )}
      role="list"
      aria-label={t("admin.operations.health")}
    >
      {cards.map((c) => {
        const tone = STATUS_TONE[c.status];
        const Icon = ICON_BY_KEY[c.key] ?? tone.icon;
        const labelKey = STATUS_LABEL_KEY[c.status];
        return (
          <Card
            key={c.key}
            role="listitem"
            className={cn("border", tone.bg)}
          >
            <CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {c.label}
                </span>
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full",
                    tone.ring,
                  )}
                  aria-hidden
                >
                  <Icon className={cn("h-4 w-4", tone.text)} />
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-sm font-semibold capitalize",
                    tone.text,
                  )}
                  data-testid={`health-${c.key}-status`}
                >
                  <span
                    className={cn("h-2 w-2 rounded-full", tone.text.replace("text-", "bg-"))}
                    aria-hidden
                  />
                  {labelKey ? t("admin.operations.healthValues." + labelKey) : c.status.replace("_", " ")}
                </span>
                {c.value ? (
                  <span
                    className="text-xs text-muted-foreground"
                    data-testid={`health-${c.key}-value`}
                  >
                    {c.value}
                  </span>
                ) : null}
              </div>
              {c.detail ? (
                <p className="text-xs text-muted-foreground line-clamp-2">
                  {c.detail}
                </p>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/** Health card used for the small "queue + perf" sub-grid below the
 *  main health row. Re-uses the same tone system but in a compact
 *  layout. */
export interface HealthMetricProps {
  label: string;
  value: string | number;
  icon?: LucideIcon;
  tone?: HealthStatus;
  className?: string;
}

export function HealthMetric({
  label,
  value,
  icon: Icon,
  tone = "healthy",
  className,
}: HealthMetricProps) {
  const palette = STATUS_TONE[tone];
  return (
    <Card className={className}>
      <CardContent className="flex flex-col gap-1 p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </span>
          {Icon ? (
            <span
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full",
                palette.ring,
              )}
              aria-hidden
            >
              <Icon className={cn("h-3.5 w-3.5", palette.text)} />
            </span>
          ) : null}
        </div>
        <span className="text-2xl font-bold tabular-nums">{value}</span>
      </CardContent>
    </Card>
  );
}
