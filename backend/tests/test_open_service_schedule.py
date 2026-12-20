"""Unit tests for the Open Services weekly-schedule engine.

Pure functions with injectable ``now`` — no DB, no freezing needed.
Reference week: Monday 2026-09-21 … Sunday 2026-09-27 (Algiers, UTC+1).
"""
from datetime import datetime, time
from zoneinfo import ZoneInfo

import pytest

from app.services.open_service_schedule import (
    ALGIERS_TZ,
    CLOSES_SOON_MINUTES,
    MAX_PERIODS_PER_DAY,
    ScheduleStatus,
    WeeklyPeriod,
    algiers_now,
    evaluate_schedule,
    validate_weekly_periods,
)

MON, TUE, WED, THU, FRI, SAT, SUN = range(7)


def alg(day: int, hour: int, minute: int = 0) -> datetime:
    """Aware Algiers datetime in the reference week (day = 21+offset)."""
    return datetime(2026, 9, 21 + day, hour, minute, tzinfo=ALGIERS_TZ)


def P(weekday: int, opens: str, closes: str) -> WeeklyPeriod:
    o_h, o_m = map(int, opens.split(":"))
    c_h, c_m = map(int, closes.split(":"))
    return WeeklyPeriod(
        weekday=weekday, opens=time(o_h, o_m), closes=time(c_h, c_m)
    )


def ev(
    periods: list[WeeklyPeriod],
    now: datetime,
    *,
    activated: bool = True,
    exceptions: dict | None = None,
) -> ScheduleStatus:
    return evaluate_schedule(
        activated=activated,
        periods=periods,
        exception_dates=exceptions or {},
        now=now,
    )


def full_week() -> list[WeeklyPeriod]:
    return [
        P(MON, "08:00", "12:00"),
        P(MON, "14:00", "18:00"),
        P(TUE, "08:00", "18:00"),
        # Wednesday: closed (no rows).
        P(THU, "08:00", "20:00"),
        P(FRI, "08:00", "13:00"),
        P(SAT, "10:00", "14:00"),
        # Sunday: closed.
    ]


# --- weekly schedule ----------------------------------------------------


def test_each_weekday_uses_own_times():
    periods = full_week()
    assert ev(periods, alg(0, 9)).is_open  # Mon morning
    assert ev(periods, alg(0, 13)).is_open is False  # Mon lunch gap
    assert ev(periods, alg(0, 15)).is_open  # Mon afternoon
    assert ev(periods, alg(1, 13)).is_open  # Tue midday (single period)
    assert ev(periods, alg(3, 19)).is_open  # Thu evening
    assert ev(periods, alg(4, 12)).is_open  # Fri morning
    assert ev(periods, alg(4, 14)).is_open is False  # Fri afternoon
    assert ev(periods, alg(5, 11)).is_open  # Sat


def test_closed_days_surface_as_closed_with_next_opening():
    periods = full_week()
    st = ev(periods, alg(2, 10))  # Wednesday, no rows
    assert st.is_open is False
    assert st.closes_at is None
    assert st.closes_soon is False
    # Next opening is Thursday 08:00 (weekday 3).
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == THU


def test_sunday_closed_next_is_monday():
    periods = full_week()
    st = ev(periods, alg(6, 10))  # Sunday
    assert st.is_open is False
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == MON


def test_multiple_periods_gap_reports_later_today():
    periods = full_week()
    st = ev(periods, alg(0, 13))  # Mon lunch gap
    assert st.is_open is False
    assert st.next_opening_time == time(14, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.day == 21  # today


def test_period_boundaries_half_open():
    periods = [P(MON, "08:00", "12:00")]
    assert ev(periods, alg(0, 8, 0)).is_open  # exactly opens → OPEN
    assert ev(periods, alg(0, 11, 59)).is_open
    assert ev(periods, alg(0, 12, 0)).is_open is False  # exactly closes → CLOSED
    assert ev(periods, alg(0, 7, 59)).is_open is False


# --- closes soon --------------------------------------------------------


def test_closes_soon_threshold_edges():
    periods = [P(MON, "08:00", "18:00")]
    assert CLOSES_SOON_MINUTES == 60
    st = ev(periods, alg(0, 16, 59))  # 61 min left
    assert st.is_open and st.closes_soon is False
    assert st.closes_at == time(18, 0)
    st = ev(periods, alg(0, 17, 0))  # exactly 60 min left → soon
    assert st.is_open and st.closes_soon is True
    st = ev(periods, alg(0, 17, 30))  # 30 min left → soon
    assert st.is_open and st.closes_soon is True
    st = ev(periods, alg(0, 12, 0))  # 6h left → not soon
    assert st.is_open and st.closes_soon is False


def test_closes_soon_false_when_closed():
    periods = [P(MON, "08:00", "18:00")]
    st = ev(periods, alg(0, 19, 0))
    assert st.is_open is False
    assert st.closes_soon is False
    assert st.closes_at is None


# --- overnight ----------------------------------------------------------


def overnight() -> list[WeeklyPeriod]:
    return [P(MON, "20:00", "02:00")]


def test_overnight_open_before_midnight():
    st = ev(overnight(), alg(0, 21, 0))
    assert st.is_open is True
    assert st.closes_at == time(2, 0)
    assert st.closes_soon is False  # 5h left


def test_overnight_spill_after_midnight():
    st = ev(overnight(), alg(1, 1, 0))  # Tue 01:00
    assert st.is_open is True
    assert st.closes_at == time(2, 0)
    assert st.closes_soon is True  # 60 min left → soon


def test_overnight_exact_midnight_is_open():
    st = ev(overnight(), alg(1, 0, 0))  # Tue 00:00
    assert st.is_open is True
    assert st.closes_at == time(2, 0)


def test_overnight_exact_boundaries():
    assert ev(overnight(), alg(0, 20, 0)).is_open is True  # opens
    assert ev(overnight(), alg(0, 19, 59)).is_open is False  # before
    assert ev(overnight(), alg(1, 2, 0)).is_open is False  # exactly closes


def test_overnight_next_opening_before_start():
    st = ev(overnight(), alg(0, 19, 0))
    assert st.is_open is False
    assert st.next_opening_time == time(20, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.day == 21


def test_overnight_after_close_next_is_next_week():
    st = ev(overnight(), alg(1, 3, 0))  # Tue 03:00
    assert st.is_open is False
    # Next Monday 20:00 (only period in the week).
    assert st.next_opening_time == time(20, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == MON


# --- activation status --------------------------------------------------


def test_deactivated_ignores_schedule():
    periods = full_week()
    st = ev(periods, alg(0, 9), activated=False)
    assert st.is_open is False
    assert st.closes_at is None
    assert st.closes_soon is False
    assert st.next_opening_date is None
    assert st.next_opening_time is None


def test_empty_week_activated_is_closed_with_no_next():
    st = ev([], alg(0, 9))
    assert st.is_open is False
    assert st.next_opening_date is None
    assert st.next_opening_time is None


# --- next opening -------------------------------------------------------


def test_next_opening_tomorrow():
    periods = [P(TUE, "08:00", "18:00")]
    st = ev(periods, alg(0, 10))  # Monday
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == TUE


def test_next_opening_after_weekend():
    periods = [P(MON, "08:00", "12:00")]
    st = ev(periods, alg(5, 10))  # Saturday
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == MON


# --- exceptions (holidays / temporary closure) --------------------------


def test_holiday_overrides_open_day():
    from datetime import date

    periods = full_week()
    monday = date(2026, 9, 21)
    st = ev(periods, alg(0, 9), exceptions={monday: "holiday"})
    assert st.is_open is False
    assert st.closure_reason == "holiday"
    # Next opening skips the holiday → Tue 08:00.
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == TUE


def test_temporary_closure_today_resumes_tomorrow():
    from datetime import date

    periods = [P(MON, "08:00", "18:00"), P(TUE, "08:00", "18:00")]
    monday = date(2026, 9, 21)
    st = ev(periods, alg(0, 9), exceptions={monday: "closure"})
    assert st.is_open is False
    assert st.closure_reason == "closure"
    # Tuesday has no exception → normal schedule resumes.
    st2 = ev(periods, alg(1, 9), exceptions={monday: "closure"})
    assert st2.is_open is True
    assert st2.closure_reason is None


def test_exception_closes_overnight_spill_into_it():
    from datetime import date

    periods = overnight()  # Mon 20:00 → Tue 02:00
    tuesday = date(2026, 9, 22)
    st = ev(periods, alg(1, 1, 0), exceptions={tuesday: "holiday"})
    assert st.is_open is False
    assert st.closure_reason == "holiday"


def test_future_holiday_skipped_by_next_opening():
    from datetime import date

    periods = [P(MON, "08:00", "12:00"), P(TUE, "08:00", "12:00")]
    # Next Monday is a holiday; from Sunday the next opening is Tuesday.
    next_monday = date(2026, 9, 28)
    st = ev(periods, alg(6, 10), exceptions={next_monday: "holiday"})
    assert st.is_open is False
    assert st.next_opening_time == time(8, 0)
    assert st.next_opening_date is not None
    assert st.next_opening_date.weekday() == TUE


# --- timezone -----------------------------------------------------------


def test_algiers_now_converts_utc():
    from datetime import timezone

    from app.core.timeutil import utcnow

    now_utc = datetime(2026, 9, 21, 12, 0, tzinfo=timezone.utc)
    local = algiers_now(now_utc)
    assert local.tzinfo == ALGIERS_TZ
    assert (local.hour, local.minute) == (13, 0)  # UTC+1 in September
    assert utcnow().tzinfo is not None


def test_naive_now_assumed_algiers():
    naive = datetime(2026, 9, 21, 9, 0)  # no tzinfo
    st = ev([P(MON, "08:00", "18:00")], naive)
    assert st.is_open is True


# --- validation ---------------------------------------------------------


def test_validate_accepts_split_day_and_overnight():
    periods = [P(MON, "08:00", "12:00"), P(MON, "14:00", "18:00")]
    assert validate_weekly_periods(periods) == periods
    assert validate_weekly_periods(overnight()) == overnight()
    assert validate_weekly_periods([]) == []


def test_validate_rejects_bad_weekday():
    with pytest.raises(ValueError, match="[Ww]eekday"):
        validate_weekly_periods([P(7, "08:00", "12:00")])


def test_validate_rejects_zero_length():
    with pytest.raises(ValueError, match="[Zz]ero-length"):
        validate_weekly_periods([P(MON, "08:00", "08:00")])


def test_validate_rejects_same_day_overlap():
    with pytest.raises(ValueError, match="[Oo]verlap"):
        validate_weekly_periods(
            [P(MON, "08:00", "12:00"), P(MON, "11:00", "14:00")]
        )


def test_validate_rejects_duplicate_periods():
    with pytest.raises(ValueError, match="[Oo]verlap"):
        validate_weekly_periods(
            [P(MON, "08:00", "12:00"), P(MON, "08:00", "12:00")]
        )


def test_validate_rejects_overnight_tail_vs_next_morning():
    # Mon 20:00→10:00 spills into Tue 09:00→12:00.
    with pytest.raises(ValueError, match="[Oo]verlap"):
        validate_weekly_periods(
            [P(MON, "20:00", "10:00"), P(TUE, "09:00", "12:00")]
        )


def test_validate_accepts_overnight_tail_before_next_morning():
    # Mon 20:00→08:00 ends exactly when Tue 08:00 starts (half-open).
    periods = [P(MON, "20:00", "08:00"), P(TUE, "08:00", "12:00")]
    assert validate_weekly_periods(periods) == periods


def test_validate_rejects_overnight_tail_vs_next_overnight_morning():
    # Mon 20:00→10:00 tail [00:00,10:00) vs Tue 22:00→09:00
    # morning part [00:00,09:00).
    with pytest.raises(ValueError, match="[Oo]verlap"):
        validate_weekly_periods(
            [P(MON, "20:00", "10:00"), P(TUE, "22:00", "09:00")]
        )


def test_validate_accepts_midnight_exact_no_spill():
    # Mon 20:00→00:00 closes exactly at midnight: no spill, so Tue
    # 00:00→08:00 is valid (half-open boundary, twice over).
    periods = [P(MON, "20:00", "00:00"), P(TUE, "00:00", "08:00")]
    assert validate_weekly_periods(periods) == periods


def test_validate_rejects_too_many_periods_per_day():
    many = [
        P(MON, f"{8 + i:02d}:00", f"{8 + i:02d}:30")
        for i in range(MAX_PERIODS_PER_DAY + 1)
    ]
    with pytest.raises(ValueError, match="[Tt]oo many"):
        validate_weekly_periods(many)
