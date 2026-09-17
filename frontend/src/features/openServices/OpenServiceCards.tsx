import { MapPin, Navigation, Phone, Route } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { OpenEntryPatient, OpenPharmacy } from "@/api/openServices";
import { useI18n } from "@/i18n";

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

export function OpenEntryCard({ entry }: { entry: OpenEntryPatient }) {
  const { t } = useI18n();
  const kindLabel =
    entry.kind === "dentist"
      ? t("openServices.kindDentist")
      : entry.kind === "doctor"
        ? t("openServices.kindDoctor")
        : t("openServices.kindClinic");
  return (
    <Card className="animate-fade-in transition-shadow hover:shadow-md">
      <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-base font-semibold leading-snug text-foreground">
              {entry.name}
            </h3>
            {entry.clinic_name ? (
              <p className="text-sm text-muted-foreground">{entry.clinic_name}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone="primary" variant="outline">
              {kindLabel}
            </Badge>
            <Badge tone="success">{t("openServices.open")}</Badge>
          </div>
        </div>
        {entry.specialty ? (
          <p className="text-sm font-medium text-foreground">{entry.specialty}</p>
        ) : null}
        {entry.description ? (
          <p className="line-clamp-3 text-sm text-muted-foreground">{entry.description}</p>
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
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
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
