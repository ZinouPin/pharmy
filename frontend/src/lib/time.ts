/** Time & countdown helpers. All backend timestamps are ISO-8601 UTC strings. */

export function parseDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Milliseconds from now until `target`. Negative if already past. */
export function msUntil(target: string | Date): number {
  return parseDate(target).getTime() - Date.now();
}

export interface CountdownParts {
  /** Total milliseconds remaining (can be negative). */
  total: number;
  /** True once the deadline is in the past. */
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Break a deadline into d/h/m/s parts for the <Countdown> component. */
export function toCountdownParts(target: string | Date): CountdownParts {
  const total = msUntil(target);
  const expired = total <= 0;
  const clamped = Math.max(0, total);
  const seconds = Math.floor(clamped / 1000) % 60;
  const minutes = Math.floor(clamped / (1000 * 60)) % 60;
  const hours = Math.floor(clamped / (1000 * 60 * 60)) % 24;
  const days = Math.floor(clamped / (1000 * 60 * 60 * 24));
  return { total, expired, days, hours, minutes, seconds };
}

/** "18h 24m" style compact label for a deadline. */
export function formatCountdown(target: string | Date): string {
  const { expired, days, hours, minutes, seconds } = toCountdownParts(target);
  if (expired) return "Expired";
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/** Urgency tone for a deadline (>6h green, <6h amber, <1h red, expired grey). */
export function deadlineTone(
  target: string | Date,
): "success" | "warning" | "danger" | "neutral" {
  const total = msUntil(target);
  if (total <= 0) return "neutral";
  if (total < 60 * 60 * 1000) return "danger";
  if (total < 6 * 60 * 60 * 1000) return "warning";
  return "success";
}

/** Relative time, e.g. "5m ago", "in 2h", "just now". */
export function formatRelative(value: string | Date, locale = "en"): string {
  const date = parseDate(value);
  const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const future = diffSec > 0;

  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 60 * 60 * 24 * 365],
    ["month", 60 * 60 * 24 * 30],
    ["day", 60 * 60 * 24],
    ["hour", 60 * 60],
    ["minute", 60],
    ["second", 1],
  ];

  for (const [unit, secs] of units) {
    if (abs >= secs || unit === "second") {
      return rtf.format(future ? Math.ceil(diffSec / secs) : Math.floor(diffSec / secs), unit);
    }
  }
  return rtf.format(0, "second");
}

/** Absolute date+time, e.g. "Jun 23, 2026, 14:30". */
export function formatDateTime(value: string | Date): string {
  return parseDate(value).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Absolute date only, e.g. "Jun 23, 2026". */
export function formatDate(value: string | Date): string {
  return parseDate(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
