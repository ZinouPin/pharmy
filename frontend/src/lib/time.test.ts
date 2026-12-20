import { describe, it, expect } from "vitest";

import {
  formatCountdown,
  deadlineTone,
  toCountdownParts,
  msUntil,
} from "@/lib/time";

describe("formatCountdown", () => {
  it("returns 'Expired' for a past deadline", () => {
    expect(formatCountdown(new Date(Date.now() - 1000))).toBe("Expired");
  });

  it("formats sub-minute deadlines as seconds", () => {
    expect(formatCountdown(new Date(Date.now() + 30_000))).toMatch(/^\d+s$/);
  });

  it("formats minute-range deadlines as 'Xm Ys'", () => {
    expect(formatCountdown(new Date(Date.now() + 5 * 60_000))).toMatch(/^\d+m \d+s$/);
  });

  it("formats hour-range deadlines as 'Xh Ym'", () => {
    expect(formatCountdown(new Date(Date.now() + 3 * 60 * 60_000))).toMatch(/^\d+h \d+m$/);
  });

  it("formats day-range deadlines as 'Xd Yh'", () => {
    expect(formatCountdown(new Date(Date.now() + 2 * 24 * 60 * 60_000))).toMatch(/^\d+d \d+h$/);
  });
});

describe("deadlineTone (F3.7 visual escalation)", () => {
  it("is 'danger' under 1 hour", () => {
    expect(deadlineTone(new Date(Date.now() + 30 * 60_000))).toBe("danger");
  });

  it("is 'warning' between 1h and 6h", () => {
    expect(deadlineTone(new Date(Date.now() + 3 * 60 * 60_000))).toBe("warning");
  });

  it("is 'success' beyond 6 hours", () => {
    expect(deadlineTone(new Date(Date.now() + 12 * 60 * 60_000))).toBe("success");
  });

  it("is 'neutral' once expired", () => {
    expect(deadlineTone(new Date(Date.now() - 1000))).toBe("neutral");
  });
});

describe("toCountdownParts", () => {
  it("reports expired=true for past deadlines", () => {
    expect(toCountdownParts(new Date(Date.now() - 5000)).expired).toBe(true);
  });

  it("reports expired=false for future deadlines", () => {
    expect(toCountdownParts(new Date(Date.now() + 5000)).expired).toBe(false);
  });
});

describe("msUntil", () => {
  it("is negative in the past", () => {
    expect(msUntil(new Date(Date.now() - 1000))).toBeLessThan(0);
  });
});
