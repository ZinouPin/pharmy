import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

import { cn } from "@/lib/cn";
import { deadlineTone, formatCountdown, toCountdownParts } from "@/lib/time";

export interface CountdownProps {
  /** ISO-8601 deadline. */
  expiresAt: string;
  /** Compact (default) vs verbose display. */
  variant?: "compact" | "verbose";
  className?: string;
}

/**
 * Live countdown to a request deadline. Ticks every second while active and
 * the tab is visible; pauses when hidden to avoid drift + wasted work, then
 * resyncs on focus. Colour escalates: green (>6h) -> amber (<6h) -> red (<1h).
 *
 * Accessible: the precise countdown is decorative; the aria-label carries a
 * stable "expires <absolute time>" so screen-reader users aren't spammed by
 * per-second updates.
 */
export function Countdown({ expiresAt, variant = "compact", className }: CountdownProps) {
  const [parts, setParts] = useState(() => toCountdownParts(expiresAt));

  useEffect(() => {
    let raf: number | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;

    const update = () => setParts(toCountdownParts(expiresAt));

    const start = () => {
      update();
      interval = setInterval(update, 1000);
    };
    const stop = () => {
      if (interval) clearInterval(interval);
      if (raf) cancelAnimationFrame(raf);
      interval = null;
      raf = null;
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [expiresAt]);

  const tone = deadlineTone(expiresAt);
  const toneClasses = {
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
    neutral: "text-muted-foreground",
  }[tone];

  const label = formatCountdown(expiresAt);
  const absolute = new Date(expiresAt).toLocaleString();
  const verbose = parts.expired
    ? "Expired"
    : `Expires in ${parts.days > 0 ? `${parts.days}d ` : ""}${parts.hours}h ${parts.minutes}m ${parts.seconds}s`;

  return (
    <span
      role="timer"
      aria-label={`Expires ${absolute}`}
      title={`Expires ${absolute}`}
      className={cn(
        "inline-flex items-center gap-1 font-medium tabular-nums",
        toneClasses,
        className,
      )}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden />
      {variant === "verbose" ? verbose : label}
    </span>
  );
}
