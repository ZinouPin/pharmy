"""Weekly operating-schedule engine for Open Services entries.

Applies ONLY to admin-curated entries (dentist/doctor/clinic).
Pharmacies NEVER touch this module — pharmacy effective-OPEN stays
app-presence + pharmacist manual flag (``presence_service``).

All evaluation happens in Africa/Algiers wall-clock time. Weekly
periods store naive ``HH:MM`` times; ``evaluate_schedule`` converts
the single injected ``now`` into Algiers first, so neither the DB
session timezone nor the browser timezone affects the verdict.

Conventions (pinned by ``tests/test_open_service_schedule.py``):

* weekday: Monday=0 … Sunday=6 (``datetime.weekday()``).
* A period ``[opens, closes)`` is half-open: exactly-at-opens is
  OPEN, exactly-at-closes is CLOSED.
* Overnight = ``closes < opens`` (strictly): the interval runs from
  ``opens`` on its weekday through ``closes`` on the NEXT calendar
  day. ``closes == opens`` is rejected as zero-length/ambiguous —
  never silently treated as 24h.
* ``closes_soon`` = currently OPEN with 0 < remaining <= 60 minutes
  (exactly 60:00 counts as soon; already-closed never counts).
* An exception date closes the whole Algiers calendar day, including
  any overnight spill from the previous day into it.
* ``next_opening`` scans today through today+7 (a full weekly cycle
  plus today's remainder). ``None`` = no opening in the window
  (e.g. empty week) — callers must NOT invent a time.

The functions are pure (no DB, no I/O); ``now`` is injectable so
tests never need time freezing.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

ALGIERS_TZ = ZoneInfo("Africa/Algiers")

#: OPEN with at most this many minutes left counts as "closes soon".
CLOSES_SOON_MINUTES = 60

#: Max opening intervals per weekday (bounds payload + eval cost).
MAX_PERIODS_PER_DAY = 6

#: Next-opening scan horizon: today + 7 days (full weekly cycle).
NEXT_OPENING_SCAN_DAYS = 8


@dataclass(frozen=True)
class WeeklyPeriod:
    weekday: int  # 0=Monday … 6=Sunday
    opens: time
    closes: time

    @property
    def overnight(self) -> bool:
        return _seconds(self.closes) < _seconds(self.opens)


@dataclass(frozen=True)
class ScheduleStatus:
    is_open: bool
    closes_at: time | None  # wall-clock Algiers HH:MM of the active period
    closes_soon: bool
    next_opening_date: date | None  # Algiers calendar day of next start
    next_opening_time: time | None
    # 'holiday' | 'closure' when closed by a schedule exception,
    # else None (weekly-schedule closed / deactivated / open).
    closure_reason: str | None = None


def algiers_now(now_utc: datetime | None = None) -> datetime:
    """Current time in Africa/Algiers (aware). Single source for the
    service layer so one request evaluates every row at the same instant."""
    from app.core.timeutil import to_aware_utc, utcnow

    base = to_aware_utc(now_utc) if now_utc is not None else utcnow()
    return base.astimezone(ALGIERS_TZ)


def _seconds(t: time) -> int:
    return t.hour * 3600 + t.minute * 60 + t.second


def _in_period(now_seconds: int, opens: time, closes: time) -> bool:
    """Half-open containment of a wall-clock second within [opens, closes),
    with overnight spill (closes < opens wraps past midnight)."""
    o, c = _seconds(opens), _seconds(closes)
    if c > o:
        return o <= now_seconds < c
    # Overnight: [opens, 24h) ∪ [00:00, closes).
    return now_seconds >= o or now_seconds < c


def evaluate_schedule(
    *,
    activated: bool,
    periods: list[WeeklyPeriod],
    exception_dates: dict[date, str],
    now: datetime,
) -> ScheduleStatus:
    """Effective patient-facing schedule state.

    ``activated`` = admin flags (``is_active and is_open``).
    Deactivated → CLOSED with no next opening (such rows are hidden
    from the patient list anyway; the engine never invents times).
    ``exception_dates`` maps Algiers date → reason ('holiday'|'closure').
    ``now`` may be any tz (converted to Algiers inside).
    """
    local = now.astimezone(ALGIERS_TZ) if now.tzinfo is not None else now.replace(
        tzinfo=ALGIERS_TZ
    )
    today = local.date()
    now_seconds = local.hour * 3600 + local.minute * 60 + local.second

    if not activated:
        return ScheduleStatus(
            is_open=False,
            closes_at=None,
            closes_soon=False,
            next_opening_date=None,
            next_opening_time=None,
        )

    reason = exception_dates.get(today)
    if reason is not None:
        nxt = _next_opening(
            periods=periods,
            exception_dates=exception_dates,
            local_now=local,
        )
        return ScheduleStatus(
            is_open=False,
            closes_at=None,
            closes_soon=False,
            next_opening_date=nxt[0] if nxt else None,
            next_opening_time=nxt[1] if nxt else None,
            closure_reason=reason,
        )

    weekday = local.weekday()
    prev_weekday = (weekday - 1) % 7

    # Overnight spill from yesterday covers [00:00, closes) today.
    for p in periods:
        if p.weekday == prev_weekday and p.overnight and now_seconds < _seconds(
            p.closes
        ):
            remaining_min = (_seconds(p.closes) - now_seconds) / 60
            return ScheduleStatus(
                is_open=True,
                closes_at=p.closes,
                closes_soon=0 < remaining_min <= CLOSES_SOON_MINUTES,
                next_opening_date=None,
                next_opening_time=None,
            )

    for p in periods:
        if p.weekday == weekday and _in_period(now_seconds, p.opens, p.closes):
            closes_dt = datetime.combine(today, p.closes, tzinfo=ALGIERS_TZ)
            if p.overnight and now_seconds >= _seconds(p.opens):
                # Closes tomorrow — roll the date forward for the countdown.
                from datetime import timedelta

                closes_dt += timedelta(days=1)
            remaining_min = (closes_dt - local).total_seconds() / 60
            return ScheduleStatus(
                is_open=True,
                closes_at=p.closes,
                closes_soon=0 < remaining_min <= CLOSES_SOON_MINUTES,
                next_opening_date=None,
                next_opening_time=None,
            )

    nxt = _next_opening(
        periods=periods, exception_dates=exception_dates, local_now=local
    )
    return ScheduleStatus(
        is_open=False,
        closes_at=None,
        closes_soon=False,
        next_opening_date=nxt[0] if nxt else None,
        next_opening_time=nxt[1] if nxt else None,
    )


def _next_opening(
    *,
    periods: list[WeeklyPeriod],
    exception_dates: dict[date, str],
    local_now: datetime,
) -> tuple[date, time] | None:
    """Next period start strictly after ``local_now`` (Algiers), skipping
    exception-closed dates. Scans today through today+7."""
    from datetime import timedelta

    today = local_now.date()
    by_weekday: dict[int, list[WeeklyPeriod]] = {}
    for p in periods:
        by_weekday.setdefault(p.weekday, []).append(p)
    for plist in by_weekday.values():
        plist.sort(key=lambda p: _seconds(p.opens))

    for offset in range(NEXT_OPENING_SCAN_DAYS):
        day = today + timedelta(days=offset)
        if day in exception_dates:
            continue
        for p in by_weekday.get(day.weekday(), []):
            start = datetime.combine(day, p.opens, tzinfo=ALGIERS_TZ)
            if start > local_now:
                return (day, p.opens)
    return None


def validate_weekly_periods(periods: list[WeeklyPeriod]) -> list[WeeklyPeriod]:
    """Semantic validation of a full weekly set. Raises ValueError with a
    human-readable message on the first problem (the service maps it to
    422). Checks: weekday range, non-zero length, per-day count cap,
    same-day overlaps (overnight ranges extended past midnight), and
    overnight-tail vs next-morning overlaps."""
    for p in periods:
        if not 0 <= p.weekday <= 6:
            raise ValueError(f"Invalid weekday: {p.weekday!r} (expected 0–6).")
        if _seconds(p.opens) == _seconds(p.closes):
            raise ValueError(
                f"Zero-length period on weekday {p.weekday} "
                f"({p.opens:%H:%M} → {p.closes:%H:%M})."
            )

    by_weekday: dict[int, list[WeeklyPeriod]] = {}
    for p in periods:
        by_weekday.setdefault(p.weekday, []).append(p)
    for weekday, plist in by_weekday.items():
        if len(plist) > MAX_PERIODS_PER_DAY:
            raise ValueError(
                f"Too many periods on weekday {weekday} "
                f"({len(plist)} > {MAX_PERIODS_PER_DAY})."
            )

    def extended(p: WeeklyPeriod) -> tuple[int, int]:
        o, c = _seconds(p.opens), _seconds(p.closes)
        return (o, c) if c > o else (o, c + 24 * 3600)

    for weekday, plist in by_weekday.items():
        ranges = [extended(p) for p in plist]
        for i in range(len(ranges)):
            for j in range(i + 1, len(ranges)):
                a_start, a_end = ranges[i]
                b_start, b_end = ranges[j]
                if a_start < b_end and b_start < a_end:
                    raise ValueError(
                        f"Overlapping periods on weekday {weekday} "
                        f"({plist[i].opens:%H:%M} → {plist[i].closes:%H:%M} "
                        f"vs {plist[j].opens:%H:%M} → {plist[j].closes:%H:%M})."
                    )
        # Overnight tails spill into the next morning: [00:00, closes)
        # must not collide with the next weekday's ranges. A same-day
        # range [qo, qc) collides iff it starts before the tail ends;
        # an overnight range collides iff it starts at/after midnight
        # before the tail ends (its head [qo, 24h) always extends past
        # any morning tail) — the latter is also caught by the pairwise
        # check when both rows share a weekday, but cross-midnight pairs
        # live on different weekdays, so check both shapes here.
        next_day = by_weekday.get((weekday + 1) % 7, [])
        for p in plist:
            if not p.overnight:
                continue
            tail_end = _seconds(p.closes)
            if tail_end == 0:
                continue  # closes exactly at midnight: no spill
            for q in next_day:
                qo, qc = _seconds(q.opens), _seconds(q.closes)
                if qc > qo:
                    collides = qo < tail_end
                else:
                    # Overnight next-day row: its morning part [00:00, qc)
                    # collides with the tail iff it is non-empty.
                    collides = qc > 0
                if collides:
                    raise ValueError(
                        f"Overnight period on weekday {weekday} "
                        f"({p.opens:%H:%M} → {p.closes:%H:%M}) overlaps "
                        f"weekday {(weekday + 1) % 7} "
                        f"({q.opens:%H:%M} → {q.closes:%H:%M})."
                    )

    return list(periods)
