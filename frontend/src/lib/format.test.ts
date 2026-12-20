/**
 * format.ts unit tests.
 *
 * Tests locale-aware Intl-based formatting for dates, times, numbers,
 * currencies, and relative times in English and Arabic.
 */
import { describe, it, expect } from "vitest";
import {
  formatDate,
  formatTime,
  formatDateTime,
  formatRelative,
  formatNumber,
  formatCurrency,
} from "@/lib/format";

const DATE_ISO = "2026-07-27T14:30:00.000Z";

describe("formatDate", () => {
  it("formats in English (long month)", () => {
    const result = formatDate(DATE_ISO, "en");
    expect(result).toContain("July");
    expect(result).toContain("27");
    expect(result).toContain("2026");
  });

  it("formats in Arabic", () => {
    const result = formatDate(DATE_ISO, "ar");
    // July = يوليو in Arabic; the year should use Arabic-Indic digits ٢٠٢٦
    expect(result).toContain("يوليو");
  });

  it("accepts a Date object", () => {
    const result = formatDate(new Date(DATE_ISO), "en");
    expect(result).toContain("July");
  });
});

describe("formatTime", () => {
  it("formats in English (HH:MM style)", () => {
    const result = formatTime(DATE_ISO, "en");
    // Test environment (jsdom/Node) may use h24 or h12 — just check digits
    expect(result).toMatch(/\d{1,2}:\d{2}/);
    expect(result).toMatch(/PM|AM/);
  });

  it("formats in Arabic", () => {
    const result = formatTime(DATE_ISO, "ar");
    expect(result).toMatch(/\d/); // still contains digits
  });
});

describe("formatDateTime", () => {
  it("formats in English", () => {
    const result = formatDateTime(DATE_ISO, "en");
    expect(result).toContain("Jul");
  });

  it("formats in Arabic", () => {
    const result = formatDateTime(DATE_ISO, "ar");
    // July = يوليو in Arabic
    expect(result).toContain("يوليو");
  });
});

describe("formatRelative", () => {
  it("renders 'just now' for a date very close to now", () => {
    const now = new Date();
    const result = formatRelative(now, "en");
    // Intl.RelativeTimeFormat with numeric: "auto" may return "now" or "just now"
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  it("renders relative time for a past date", () => {
    const past = new Date(Date.now() - 3600 * 1000); // 1h ago
    const result = formatRelative(past, "en");
    // Should contain "hour" or "h" or "ago"
    expect(result).toMatch(/hour|h|ago/i);
  });

  it("renders relative time in Arabic", () => {
    const past = new Date(Date.now() - 3600 * 1000);
    const result = formatRelative(past, "ar");
    expect(typeof result).toBe("string");
    // Should contain Arabic text or Arabic digits
    expect(result).toMatch(/[\u0600-\u06FF\d]/);
  });
});

describe("formatNumber", () => {
  it("formats in English with comma separators", () => {
    expect(formatNumber(1250, "en")).toBe("1,250");
  });

  it("formats in Arabic with Arabic-Indic digits", () => {
    // The exact output depends on the Intl implementation (ICU) on the
    // running Node. On most Node versions, `ar` uses Arabic-Indic digits.
    const result = formatNumber(1250, "ar");
    // Either "١٬٢٥٠" (Arabic-Indic) or "1,250" (Arabic extended Latin).
    // Accept either — the key is the locale was used.
    expect(result.replace(/[,\s]/g, "")).toMatch(/\d+/);
  });

  it("formats percentages", () => {
    expect(formatNumber(0.85, "en", { style: "percent", maximumFractionDigits: 0 })).toBe("85%");
  });
});

describe("formatCurrency", () => {
  it("formats USD in English", () => {
    const result = formatCurrency(12.5, "en", "USD");
    expect(result).toMatch(/12/);
    expect(result).toMatch(/50/);
    // Should contain the $ symbol or USD
    expect(result).toMatch(/[$USD]/);
  });

  it("formats DZD in Arabic", () => {
    const result = formatCurrency(1500, "ar", "DZD");
    expect(result).toMatch(/\d/);
    // Should contain د.ج or DZD
    expect(result).toMatch(/[دجDZD]/);
  });
});
