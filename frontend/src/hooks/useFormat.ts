/**
 * React hook that returns locale-bound format helpers.
 *
 * Automatically re-creates the helpers when the active locale changes.
 * Use in components that render dates, times, numbers, or currencies.
 *
 * ```tsx
 * const { formatDate, formatRelative, formatNumber } = useFormat();
 * return <span>{formatDate(createdAt)}</span>;
 * ```
 */
import { useMemo } from "react";
import { useI18n } from "@/i18n";
import {
  formatDate,
  formatTime,
  formatDateTime,
  formatRelative,
  formatNumber,
  formatCurrency,
} from "@/lib/format";

export function useFormat() {
  const { locale } = useI18n();

  return useMemo(
    () => ({
      formatDate: (value: string | Date, opts?: Intl.DateTimeFormatOptions) =>
        formatDate(value, locale, opts),
      formatTime: (value: string | Date, opts?: Intl.DateTimeFormatOptions) =>
        formatTime(value, locale, opts),
      formatDateTime: (value: string | Date, opts?: Intl.DateTimeFormatOptions) =>
        formatDateTime(value, locale, opts),
      formatRelative: (value: string | Date) =>
        formatRelative(value, locale),
      formatNumber: (value: number, opts?: Intl.NumberFormatOptions) =>
        formatNumber(value, locale, opts),
      formatCurrency: (value: number, currency: string, opts?: Intl.NumberFormatOptions) =>
        formatCurrency(value, locale, currency, opts),
    }),
    [locale],
  );
}
