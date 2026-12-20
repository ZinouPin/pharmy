import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { OpenEntryAdmin, WeeklyPeriod } from "@/api/openServices";
import {
  useAddOpenException,
  useAdminOpenSchedule,
  useDeleteOpenException,
  useSaveOpenSchedule,
} from "@/hooks/useOpenServices";
import { useI18n } from "@/i18n";
import {
  WEEKDAYS_MON_FIRST,
  algiersTodayISO,
  weekdayName,
} from "@/features/openServices/scheduleDisplay";
import { cn } from "@/lib/cn";

const MAX_PERIODS_PER_DAY = 6;

interface DayDraft {
  enabled: boolean;
  periods: { opens: string; closes: string }[];
}

function emptyWeek(): Record<number, DayDraft> {
  const week: Record<number, DayDraft> = {};
  for (const d of WEEKDAYS_MON_FIRST) week[d] = { enabled: false, periods: [] };
  return week;
}

/**
 * Weekly operating-hours editor for one entry (dentist/doctor/clinic).
 * Mount remount-per-target (key={entry.id}) so drafts never leak
 * between entries — same contract as EntryDialog.
 */
export function OpenServiceScheduleDialog({
  entry,
  open,
  onClose,
}: {
  entry: OpenEntryAdmin;
  open: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const schedule = useAdminOpenSchedule(entry.id, open);
  const save = useSaveOpenSchedule();
  const addException = useAddOpenException();
  const deleteException = useDeleteOpenException();

  // Draft seeded once per mount from the loaded schedule (text state
  // is the single source of truth — same pattern as the GPS texts).
  const [draft, setDraft] = useState<Record<number, DayDraft> | null>(null);
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current || !schedule.data) return;
    seededRef.current = true;
    const week = emptyWeek();
    for (const p of schedule.data.periods) {
      const day = week[p.weekday];
      if (!day || day.periods.length >= MAX_PERIODS_PER_DAY) continue;
      day.enabled = true;
      day.periods.push({ opens: p.opens, closes: p.closes });
    }
    setDraft(week);
  }, [schedule.data]);

  const [excDate, setExcDate] = useState("");
  const [excReason, setExcReason] = useState<"holiday" | "closure">("holiday");

  const patchDay = (weekday: number, next: DayDraft) => {
    setDraft((prev) => (prev ? { ...prev, [weekday]: next } : prev));
  };

  const onSaveWeek = () => {
    if (!draft) return;
    const periods: WeeklyPeriod[] = [];
    for (const d of WEEKDAYS_MON_FIRST) {
      const day = draft[d];
      if (!day.enabled) continue;
      for (const p of day.periods) {
        if (!p.opens || !p.closes) return; // time inputs always fill these
        periods.push({ weekday: d, opens: p.opens, closes: p.closes });
      }
    }
    save.mutate(
      { id: entry.id, periods },
      { onSuccess: () => onClose() },
    );
  };

  const todayISO = algiersTodayISO();
  const todayClosure = schedule.data?.exceptions.find((e) => e.date === todayISO);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent title={t("openServices.hoursTitle")}>
        {schedule.isLoading || !draft ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-muted-foreground">{t("openServices.hoursHint")}</p>
            <div className="flex flex-col gap-3" role="group" aria-label={t("openServices.hoursTitle")}>
              {WEEKDAYS_MON_FIRST.map((weekday) => {
                const day = draft[weekday];
                return (
                  <div key={weekday} className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold text-foreground">
                        {weekdayName(weekday, locale)}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={day.enabled}
                        aria-label={weekdayName(weekday, locale)}
                        onClick={() =>
                          patchDay(weekday, {
                            enabled: !day.enabled,
                            periods:
                              !day.enabled && day.periods.length === 0
                                ? [{ opens: "08:00", closes: "12:00" }]
                                : day.periods,
                          })
                        }
                        className={cn(
                          "inline-flex items-center rounded-button border px-3 py-1 text-xs font-medium transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          day.enabled
                            ? "border-success bg-success/10 text-success"
                            : "border-border text-muted-foreground hover:border-muted-foreground/40",
                        )}
                      >
                        {day.enabled ? t("openServices.open") : t("openServices.closed")}
                      </button>
                    </div>
                    {day.enabled ? (
                      <div className="flex flex-col gap-1.5">
                        {day.periods.map((p, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <label className="flex flex-1 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                              {t("openServices.periodOpens")}
                              <Input
                                type="time"
                                dir="ltr"
                                value={p.opens}
                                aria-label={`${weekdayName(weekday, locale)} ${t("openServices.periodOpens")} ${i + 1}`}
                                onChange={(e) => {
                                  const periods = day.periods.slice();
                                  periods[i] = { ...p, opens: e.target.value };
                                  patchDay(weekday, { ...day, periods });
                                }}
                              />
                            </label>
                            <span aria-hidden className="pt-5 text-muted-foreground">→</span>
                            <label className="flex flex-1 flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                              {t("openServices.periodCloses")}
                              <Input
                                type="time"
                                dir="ltr"
                                value={p.closes}
                                aria-label={`${weekdayName(weekday, locale)} ${t("openServices.periodCloses")} ${i + 1}`}
                                onChange={(e) => {
                                  const periods = day.periods.slice();
                                  periods[i] = { ...p, closes: e.target.value };
                                  patchDay(weekday, { ...day, periods });
                                }}
                              />
                            </label>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`${t("openServices.removePeriod")} ${i + 1}`}
                              disabled={day.periods.length <= 1}
                              onClick={() => {
                                patchDay(weekday, {
                                  ...day,
                                  periods: day.periods.filter((_, j) => j !== i),
                                });
                              }}
                              className="mt-5 px-2"
                            >
                              <X className="h-4 w-4" aria-hidden />
                            </Button>
                          </div>
                        ))}
                        {day.periods.length < MAX_PERIODS_PER_DAY ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden />}
                            onClick={() =>
                              patchDay(weekday, {
                                ...day,
                                periods: [...day.periods, { opens: "14:00", closes: "18:00" }],
                              })
                            }
                            className="w-fit"
                          >
                            {t("openServices.addPeriod")}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
              <h4 className="text-sm font-semibold text-foreground">
                {t("openServices.exceptionsTitle")}
              </h4>
              {(schedule.data?.exceptions ?? []).map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-muted-foreground" dir="ltr">{e.date}</span>
                  <span className="font-medium text-foreground">
                    {e.reason === "holiday"
                      ? t("openServices.reasonHoliday")
                      : t("openServices.reasonClosure")}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`${t("openServices.removePeriod")}: ${e.date}`}
                    disabled={deleteException.isPending}
                    onClick={() =>
                      deleteException.mutate({ entryId: entry.id, exceptionId: e.id })
                    }
                    className="px-2"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  {t("openServices.exceptionDateLabel")}
                  <Input
                    type="date"
                    dir="ltr"
                    value={excDate}
                    min={todayISO}
                    onChange={(e) => setExcDate(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  {t("openServices.exceptionReasonLabel")}
                  <Select
                    value={excReason}
                    onChange={(e) => setExcReason(e.target.value as "holiday" | "closure")}
                    aria-label={t("openServices.exceptionReasonLabel")}
                  >
                    <option value="holiday">{t("openServices.reasonHoliday")}</option>
                    <option value="closure">{t("openServices.reasonClosure")}</option>
                  </Select>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!excDate || addException.isPending}
                  onClick={() =>
                    addException.mutate(
                      { id: entry.id, date: excDate, reason: excReason },
                      { onSuccess: () => setExcDate("") },
                    )
                  }
                >
                  {t("openServices.addException")}
                </Button>
              </div>
              {todayClosure ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={deleteException.isPending}
                  onClick={() =>
                    deleteException.mutate({ entryId: entry.id, exceptionId: todayClosure.id })
                  }
                  className="w-fit"
                >
                  {t("openServices.reopenToday")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={addException.isPending}
                  onClick={() =>
                    addException.mutate({ id: entry.id, date: todayISO, reason: "closure" })
                  }
                  className="w-fit"
                >
                  {t("openServices.closeToday")}
                </Button>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            loading={save.isPending}
            disabled={schedule.isLoading || !draft}
            onClick={onSaveWeek}
          >
            {t("openServices.adminSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
