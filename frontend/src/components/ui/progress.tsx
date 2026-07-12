import { cn } from "@/lib/cn";

export interface ProgressBarProps {
  /** 0–100. */
  value: number;
  /** Accessible label describing what's progressing. */
  label?: string;
  className?: string;
}

/**
 * Determinate progress bar (F3.2 upload indicator).
 *
 * Accessible: role="progressbar" with aria-valuenow/min/max. The label is
 * rendered as an sr-only description so screen readers announce progress.
 */
export function ProgressBar({ value, label = "Uploading", className }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
