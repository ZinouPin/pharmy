import { useState } from "react";
import { ChevronDown, MapPin, Navigation, Phone, Route } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { OpenEntryPatient, OpenPharmacy } from "@/api/openServices";
import { usePatientEntrySchedule } from "@/hooks/useOpenServices";
import { useI18n } from "@/i18n";
import {
  WEEKDAYS_MON_FIRST,
  algiersWeekday,
  isClosingSoonLocal,
  useScheduleTick,
  weekdayName,
} from "@/features/openServices/scheduleDisplay";
import { cn } from "@/lib/cn";

/**
 * Patient directory cards (Open Services). Render name / phone /
 * visible address (+ specialty etc.) with tel: + directions actions.
 * GPS coordinates never appear here — the API types don't even carry
 * them; distance/directions arrive precomputed.
 */
export function OpenPharmacyCard({ pharmacy }: { pharmacy: OpenPharmacy }) {
  const { t } = useI18n();
  return (
    <Card className="animate-fade-in transition-shadow hover:shadow-md">
      <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold leading-snug text-foreground">
            {pharmacy.pharmacy_name}
          </h3>
          <Badge tone="success">{t("openServices.open")}</Badge>
        </div>
        {pharmacy.phone ? (
          <a
            href={`tel:${pharmacy.phone.replace(/\s/g, "")}`}
            dir="ltr"
            className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Phone className="h-4 w-4" aria-hidden />
            {pharmacy.phone}
          </a>
        ) : null}
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{pharmacy.pharmacy_address}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
          {pharmacy.distance_km !== null ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
              <Route className="h-3.5 w-3.5" aria-hidden />
              {t("openServices.distanceKm", { count: pharmacy.distance_km })}
            </span>
          ) : null}
          {pharmacy.directions_url ? (
            <a
              href={pharmacy.directions_url}
              target="_blank"
              rel="noopener noreferrer"
              className="ms-auto inline-flex items-center gap-1.5 rounded-button bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Navigation className="h-3.5 w-3.5" aria-hidden />
              {t("openServices.getDirections")}
            </a>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Effective schedule status for one entry (dentist/doctor/clinic only —
 * pharmacy cards keep the presence badge and never render this).
 *
 * The badge reflects the BACKEND verdict (`is_currently_open`). The
 * "closes soon" label may additionally flip on via the shared 30s
 * presentation tick when the Algiers wall-clock enters the last 60
 * minutes — it never flips open→closed (server stays authoritative).
 */
function EntryScheduleStatus({ entry }: { entry: OpenEntryPatient }) {
  const { t, locale } = useI18n();
  useScheduleTick();
  const soon =
    entry.closes_soon ||
    (entry.is_currently_open &&
      isClosingSoonLocal(entry.closes_at, new Date()));

  let detail: string | null = null;
  if (entry.is_currently_open) {
    if (entry.closes_at) {
      detail = soon
        ? t("openServices.closesSoon", { time: entry.closes_at })
        : t("openServices.closesAt", { time: entry.closes_at });
    }
  } else if (entry.closure_reason === "closure") {
    detail = t("openServices.temporarilyClosed");
  } else if (entry.closure_reason === "holiday") {
    detail = t("openServices.holidayClosed");
  } else if (entry.next_opening_time) {
    if (entry.next_opening_today) {
      detail = t("openServices.opensTodayAt", { time: entry.next_opening_time });
    } else if (entry.next_opening_tomorrow) {
      detail = t("openServices.opensTomorrowAt", { time: entry.next_opening_time });
    } else if (entry.next_opening_weekday !== null) {
      detail = t("openServices.opensDayAt", {
        day: weekdayName(entry.next_opening_weekday, locale),
        time: entry.next_opening_time,
      });
    }
  } else {
    detail = t("openServices.noScheduledHours");
  }

  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 rounded-input px-3 py-1.5",
        entry.is_currently_open ? "bg-success/10" : "bg-muted/60",
      )}
    >
      {/* Live dot — same pulsing pattern as the admin operations feed. */}
      <span
        aria-hidden
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          entry.is_currently_open ? "animate-pulse bg-success" : "bg-muted-foreground/60",
        )}
      />
      <span
        className={cn(
          "text-sm font-semibold",
          entry.is_currently_open ? "text-success" : "text-muted-foreground",
        )}
      >
        {entry.is_currently_open ? t("openServices.open") : t("openServices.closed")}
      </span>
      {detail ? (
        <span
          className={cn(
            "text-xs",
            soon ? "font-semibold text-warning" : "font-medium text-muted-foreground",
          )}
        >
          <span aria-hidden>·</span> <span dir="ltr">{detail}</span>
        </span>
      ) : null}
    </div>
  );
}

/** "View hours" expander — weekly periods only (fetched lazily). */
function EntryHoursExpander({ entryId }: { entryId: string }) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const schedule = usePatientEntrySchedule(entryId, expanded);
  // Re-render on the shared presentation tick so the today-highlight
  // flips at midnight without refetching.
  useScheduleTick();
  const todayWeekday = algiersWeekday(new Date());
  const periodsByDay = new Map<number, { opens: string; closes: string }[]>();
  for (const p of schedule.data?.periods ?? []) {
    const list = periodsByDay.get(p.weekday) ?? [];
    list.push({ opens: p.opens, closes: p.closes });
    periodsByDay.set(p.weekday, list);
  }
  return (
    <div>
      <Button
        type="button"
        variant="link"
        size="sm"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="h-auto p-0 text-xs"
      >
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden
        />
        {expanded ? t("openServices.hideHours") : t("openServices.viewHours")}
      </Button>
      {expanded ? (
        <div
          className="mt-2 flex flex-col gap-0.5 rounded-input bg-muted/40 p-2"
          aria-live="polite"
        >
          {schedule.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : (
            WEEKDAYS_MON_FIRST.map((weekday) => {
              const list = periodsByDay.get(weekday) ?? [];
              const isToday = weekday === todayWeekday;
              return (
                <div
                  key={weekday}
                  data-today={isToday || undefined}
                  className={cn(
                    "flex items-baseline justify-between gap-3 rounded px-2 py-1 text-xs",
                    isToday && "bg-primary/10",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 font-semibold",
                      isToday ? "text-primary" : "text-foreground",
                    )}
                  >
                    {isToday ? (
                      <span
                        aria-hidden
                        className="h-1.5 w-1.5 rounded-full bg-primary"
                      />
                    ) : null}
                    {weekdayName(weekday, locale)}
                  </span>
                  {list.length > 0 ? (
                    <span
                      dir="ltr"
                      className={cn(
                        "font-semibold",
                        isToday ? "text-primary" : "text-foreground",
                      )}
                    >
                      {list.map((p) => `${p.opens} – ${p.closes}`).join(" · ")}
                    </span>
                  ) : (
                    <span className="font-medium text-muted-foreground">
                      {t("openServices.closed")}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

export function OpenEntryCard({ entry }: { entry: OpenEntryPatient }) {
  const { t } = useI18n();
  const kindLabel =
    entry.kind === "dentist"
      ? t("openServices.kindDentist")
      : entry.kind === "doctor"
        ? t("openServices.kindDoctor")
        : t("openServices.kindClinic");
  return (
    <Card className="group animate-fade-in transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-within:border-primary/40">
      <CardContent className="flex flex-col gap-2 p-3 sm:p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <h3 className="text-base font-semibold leading-snug text-foreground">
              {entry.name}
            </h3>
            {entry.clinic_name ? (
              <p className="text-sm leading-snug text-muted-foreground">{entry.clinic_name}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone="primary" variant="outline">
              {kindLabel}
            </Badge>
          </div>
        </div>
        <EntryScheduleStatus entry={entry} />
        {entry.specialty ? (
          <p className="text-sm font-medium text-foreground">{entry.specialty}</p>
        ) : null}
        {entry.description ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{entry.description}</p>
        ) : null}
        <a
          href={`tel:${entry.phone.replace(/\s/g, "")}`}
          dir="ltr"
          className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Phone className="h-4 w-4" aria-hidden />
          {entry.phone}
        </a>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{entry.address}</span>
        </p>
        <EntryHoursExpander entryId={entry.id} />
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
          {entry.distance_km !== null ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
              <Route className="h-3.5 w-3.5" aria-hidden />
              {t("openServices.distanceKm", { count: entry.distance_km })}
            </span>
          ) : null}
          {entry.directions_url ? (
            <a
              href={entry.directions_url}
              target="_blank"
              rel="noopener noreferrer"
              className="ms-auto inline-flex items-center gap-1.5 rounded-button bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Navigation className="h-3.5 w-3.5" aria-hidden />
              {t("openServices.getDirections")}
            </a>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
