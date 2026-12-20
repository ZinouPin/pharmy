import { useSyncExternalStore } from "react";

/**
 * Schedule presentation helpers (Open Services, entries only).
 *
 * The backend is authoritative for availability: it evaluates the week
 * in Africa/Algiers and ships wall-clock "HH:MM" strings. This module
 * only formats those strings (Intl weekday names, LTR times) and runs
 * ONE shared 30s tick so "Closes at" can flip to "Closes soon" locally
 * without refetching the list (no polling — the tick never hits the
 * network).
 *
 * Rules enforced here mirror the backend engine:
 * - closes-soon = open with 0 < remaining <= 60 minutes. The local
 *   tick may only UPGRADE "Closes at" to "Closes soon"; it never flips
 *   open→closed (the server verdict stands until the next refetch).
 * - Times render dir="ltr" (same as phone numbers) so RTL layouts
 *   don't scramble "08:00".
 */

const TICK_MS = 30_000;

/* Shared tick store: one interval no matter how many cards subscribe. */

let tick = 0;
let subscribers = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(onChange: () => void): () => void {
  subscribers += 1;
  if (timer === null) {
    timer = setInterval(() => {
      tick += 1;
      onChange();
    }, TICK_MS);
  }
  return () => {
    subscribers -= 1;
    if (subscribers <= 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function getSnapshot(): number {
  return tick;
}

function getServerSnapshot(): number {
  return tick;
}

/** Re-renders the caller every 30s (presentation only, no fetching). */
export function useScheduleTick(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/* Algiers wall-clock helpers (browser Intl, explicit timeZone — never
 * the browser's local zone). */

function algiersMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Algiers",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string): number => {
    const part = parts.find((p) => p.type === type);
    return part ? parseInt(part.value, 10) : 0;
  };
  return get("hour") * 60 + get("minute");
}

function hhmmToMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/**
 * Local closes-soon refinement: true when the Algiers wall-clock is
 * within (0, 60] minutes before `closesAt` (modulo a day, so overnight
 * periods work). The caller must AND this with the server's
 * `is_currently_open` — never show "soon" for a closed service.
 */
export function isClosingSoonLocal(closesAt: string | null, now: Date): boolean {
  if (!closesAt) return false;
  const closes = hhmmToMinutes(closesAt);
  if (closes === null) return false;
  const remaining = (closes - algiersMinutes(now) + 24 * 60) % (24 * 60);
  return remaining > 0 && remaining <= 60;
}

/** Today in Africa/Algiers as ISO YYYY-MM-DD (en-CA formats that way). */
export function algiersTodayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Algiers",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const WEEKDAY_SHORT_TO_MON_FIRST: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

/** Current weekday in Africa/Algiers (Monday=0 … Sunday=6). */
export function algiersWeekday(now: Date = new Date()): number {
  const short = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Algiers",
    weekday: "short",
  }).format(now);
  return WEEKDAY_SHORT_TO_MON_FIRST[short] ?? 0;
}

/** Monday=0 … Sunday=6 → localized long weekday name. */
export function weekdayName(weekday: number, locale: string): string {
  // 2026-09-21 is a Monday; Algeria has no DST, so a fixed reference
  // week is safe for name lookup regardless of the viewer's zone.
  const ref = new Date(Date.UTC(2026, 8, 21 + weekday, 12, 0, 0));
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    timeZone: "Africa/Algiers",
  }).format(ref);
}

/** Ordered weekday numbers starting Monday (matches backend 0–6). */
export const WEEKDAYS_MON_FIRST: readonly number[] = [0, 1, 2, 3, 4, 5, 6];
