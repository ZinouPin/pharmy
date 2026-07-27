/**
 * Locale-aware number, date, currency, and relative-time formatting.
 *
 * All functions take the active `locale` as the first argument so they can be
 * called from both React components (via the hook in useFormat.ts) and from
 * module-level code (e.g. the axios interceptor that uses the default locale).
 *
 * Intl.DateTimeFormat / Intl.NumberFormat are memoised per locale across calls
 * inside the same module scope — no re-allocation on every render.
 */

/* ---------- cache helpers ---------- */

const dateTimeFormatCache = new Map<string, Intl.DateTimeFormat>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();
const relativeTimeFormatCache = new Map<string, Intl.RelativeTimeFormat>();

function getDTF(
  locale: string,
  opts?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}:${JSON.stringify(opts)}`;
  let fmt = dateTimeFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, opts);
    dateTimeFormatCache.set(key, fmt);
  }
  return fmt;
}

function getNF(
  locale: string,
  opts?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale}:${JSON.stringify(opts)}`;
  let fmt = numberFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, opts);
    numberFormatCache.set(key, fmt);
  }
  return fmt;
}

function getRTF(
  locale: string,
  opts?: Intl.RelativeTimeFormatOptions,
): Intl.RelativeTimeFormat {
  const key = `${locale}:${JSON.stringify(opts)}`;
  let fmt = relativeTimeFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.RelativeTimeFormat(locale, opts);
    relativeTimeFormatCache.set(key, fmt);
  }
  return fmt;
}

/* ---------- helpers ---------- */

function parse(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Absolute date, e.g. "July 27, 2026" / "٢٧ يوليو ٢٠٢٦". */
export function formatDate(
  value: string | Date,
  locale: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  return getDTF(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    ...opts,
  }).format(parse(value));
}

/** Absolute time, e.g. "2:30 PM" / "٢:٣٠ م". */
export function formatTime(
  value: string | Date,
  locale: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  return getDTF(locale, {
    hour: "2-digit",
    minute: "2-digit",
    ...opts,
  }).format(parse(value));
}

/** Combined date + time, e.g. "Jun 23, 2026, 2:30 PM" / "٢٣ يونيو ٢٠٢٦، ٢:٣٠ م". */
export function formatDateTime(
  value: string | Date,
  locale: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  return getDTF(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...opts,
  }).format(parse(value));
}

/** Relative time, e.g. "5m ago", "in 2h", "just now". */
export function formatRelative(value: string | Date, locale: string): string {
  const date = parse(value);
  const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = getRTF(locale, { numeric: "auto" });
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

/** Formatted number, e.g. "1,250" / "١٬٢٥٠". */
export function formatNumber(
  value: number,
  locale: string,
  opts?: Intl.NumberFormatOptions,
): string {
  return getNF(locale, opts).format(value);
}

/** Formatted currency, e.g. "$12.50" stays the same since the currency code
 *  determines the symbol (USD → $, EUR → €, DZD → د.ج). */
export function formatCurrency(
  value: number,
  locale: string,
  currency: string,
  opts?: Intl.NumberFormatOptions,
): string {
  return getNF(locale, {
    style: "currency",
    currency,
    ...opts,
  }).format(value);
}
