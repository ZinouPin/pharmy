import { describe, it, expect } from "vitest";

import {
  WEEKDAYS_MON_FIRST,
  algiersWeekday,
  isClosingSoonLocal,
  weekdayName,
} from "@/features/openServices/scheduleDisplay";

/** Fixed instant: Tue 2026-09-22 10:30 UTC = 11:30 Algiers (UTC+1). */
function at(isoUtc: string): Date {
  return new Date(isoUtc);
}

describe("isClosingSoonLocal", () => {
  it("is false with no closing time or garbage input", () => {
    expect(isClosingSoonLocal(null, at("2026-09-22T10:30:00Z"))).toBe(false);
    expect(isClosingSoonLocal("25:99", at("2026-09-22T10:30:00Z"))).toBe(false);
  });

  it("is false with more than 60 minutes left", () => {
    // 11:30 Algiers, closes 18:00 → 390 min.
    expect(isClosingSoonLocal("18:00", at("2026-09-22T10:30:00Z"))).toBe(false);
  });

  it("is true at exactly 60 minutes and below", () => {
    // 11:30 → 12:30 is exactly 60.
    expect(isClosingSoonLocal("12:30", at("2026-09-22T10:30:00Z"))).toBe(true);
    expect(isClosingSoonLocal("12:00", at("2026-09-22T10:30:00Z"))).toBe(true);
  });

  it("is false once the closing time has passed (never negative)", () => {
    expect(isClosingSoonLocal("11:30", at("2026-09-22T10:30:00Z"))).toBe(false);
    expect(isClosingSoonLocal("09:00", at("2026-09-22T10:30:00Z"))).toBe(false);
  });

  it("handles overnight periods across midnight", () => {
    // 00:30 Algiers, closes 02:00 → 90 min → not soon.
    expect(isClosingSoonLocal("02:00", at("2026-09-21T23:30:00Z"))).toBe(false);
    // 01:30 Algiers, closes 02:00 → 30 min → soon.
    expect(isClosingSoonLocal("02:00", at("2026-09-22T00:30:00Z"))).toBe(true);
  });
});

describe("weekdayName", () => {
  it("names Monday=0 through Sunday=6 in English", () => {
    expect(weekdayName(0, "en")).toBe("Monday");
    expect(weekdayName(6, "en")).toBe("Sunday");
  });

  it("localizes names (French, Arabic smoke test)", () => {
    expect(weekdayName(0, "fr")).toBe("lundi");
    expect(typeof weekdayName(0, "ar")).toBe("string");
    expect(weekdayName(0, "ar").length).toBeGreaterThan(0);
  });

  it("covers a full Monday-first week", () => {
    expect(WEEKDAYS_MON_FIRST).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe("algiersWeekday", () => {
  it("maps Monday and Sunday in Algiers time", () => {
    // Mon 2026-09-21 13:00 Algiers.
    expect(algiersWeekday(new Date("2026-09-21T12:00:00Z"))).toBe(0);
    // Sun 2026-09-27 13:00 Algiers.
    expect(algiersWeekday(new Date("2026-09-27T12:00:00Z"))).toBe(6);
  });

  it("resolves midnight edges in Algiers, not UTC", () => {
    // 23:30 UTC Monday = 00:30 Tuesday in Algiers.
    expect(algiersWeekday(new Date("2026-09-21T23:30:00Z"))).toBe(1);
  });
});
