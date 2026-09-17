import { Suspense, lazy, useEffect, useState } from "react";
import { MapPin } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useClearGpsLocation, useSetGpsLocation } from "@/hooks/useAdmin";
import { useI18n } from "@/i18n";
import type { PharmacyAdmin } from "@/types/domain";
import type { GpsPoint } from "./GpsMapPicker";

// Leaflet (~150KB) loads only when an admin opens this dialog.
const GpsMapPicker = lazy(() =>
  import("./GpsMapPicker").then((m) => ({ default: m.GpsMapPicker })),
);

export interface GpsLocationDialogProps {
  /** Null = closed. */
  pharmacy: PharmacyAdmin | null;
  onClose: () => void;
}

function isValidPoint(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Admin GPS editor. Shows the pharmacist-entered visible address
 * (read-only) next to the admin-controlled GPS location, with an explicit
 * "not equal" note. Save/clear go through the admin-only endpoints; the
 * pharmacist profile endpoints cannot carry these fields.
 */
export function GpsLocationDialog({ pharmacy, onClose }: GpsLocationDialogProps) {
  const { t } = useI18n();
  const setGps = useSetGpsLocation();
  const clearGps = useClearGpsLocation();
  const [point, setPoint] = useState<GpsPoint | null>(null);
  const [latText, setLatText] = useState("");
  const [lngText, setLngText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // Seed from the row every time a (different) pharmacy is opened.
  useEffect(() => {
    if (!pharmacy) return;
    const hasGps = pharmacy.gps_latitude !== null && pharmacy.gps_longitude !== null;
    setPoint(
      hasGps
        ? { lat: pharmacy.gps_latitude as number, lng: pharmacy.gps_longitude as number }
        : null,
    );
    setLatText(hasGps ? String(pharmacy.gps_latitude) : "");
    setLngText(hasGps ? String(pharmacy.gps_longitude) : "");
    setError(null);
    setConfirmClear(false);
  }, [pharmacy?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pharmacy) return null;
  const hasExistingGps =
    pharmacy.gps_latitude !== null && pharmacy.gps_longitude !== null;

  function applyPoint(p: GpsPoint) {
    setPoint(p);
    setLatText(String(p.lat));
    setLngText(String(p.lng));
    setError(null);
  }

  function applyText(which: "lat" | "lng", raw: string) {
    if (which === "lat") setLatText(raw);
    else setLngText(raw);
    const lat = which === "lat" ? Number(raw) : Number(latText);
    const lng = which === "lng" ? Number(raw) : Number(lngText);
    if (raw.trim() !== "" && Number.isFinite(lat) && Number.isFinite(lng)) {
      setPoint({ lat, lng });
    }
    setError(null);
  }

  function handleSave() {
    const lat = Number(latText);
    const lng = Number(lngText);
    if (!isValidPoint(lat, lng)) {
      setError(t("admin.pharmacies.gpsInvalid"));
      return;
    }
    setGps.mutate(
      { userId: pharmacy.user_id, latitude: lat, longitude: lng },
      { onSuccess: () => onClose() },
    );
  }

  function handleClear() {
    clearGps.mutate(pharmacy.user_id, {
      onSuccess: () => {
        setConfirmClear(false);
        onClose();
      },
    });
  }

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent
          title={`${t("admin.pharmacies.gpsDialogTitle")}: ${pharmacy.pharmacy_name}`}
          description={t("admin.pharmacies.gpsSeparationNote")}
          className="max-w-2xl"
        >
          <div className="flex flex-col gap-4">
            <div className="rounded-input bg-muted/60 px-3 py-2 text-sm">
              <p className="text-xs font-medium text-muted-foreground">
                {t("admin.pharmacies.gpsVisibleAddressLabel")}
              </p>
              <p className="mt-0.5 flex items-start gap-1.5 text-foreground">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                {pharmacy.pharmacy_address}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-foreground">
                {t("admin.pharmacies.gpsLocationLabel")}
              </p>
              <Suspense
                fallback={<Skeleton className="h-64 w-full" aria-label={t("common.loading")} />}
              >
                <GpsMapPicker value={point} onChange={applyPoint} />
              </Suspense>
              <p className="text-xs text-muted-foreground">{t("admin.pharmacies.gpsHint")}</p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="gps-lat" className="text-sm font-medium text-foreground">
                  {t("admin.pharmacies.gpsLatitude")}
                </label>
                <Input
                  id="gps-lat"
                  inputMode="decimal"
                  placeholder="36.7538"
                  value={latText}
                  onChange={(e) => applyText("lat", e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="gps-lng" className="text-sm font-medium text-foreground">
                  {t("admin.pharmacies.gpsLongitude")}
                </label>
                <Input
                  id="gps-lng"
                  inputMode="decimal"
                  placeholder="3.0588"
                  value={lngText}
                  onChange={(e) => applyText("lng", e.target.value)}
                />
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            {hasExistingGps ? (
              <Button
                variant="outline"
                onClick={() => setConfirmClear(true)}
                className="sm:mr-auto"
              >
                {t("admin.pharmacies.gpsClear")}
              </Button>
            ) : null}
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button onClick={handleSave} loading={setGps.isPending}>
              {t("admin.pharmacies.gpsSave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={t("admin.pharmacies.gpsClear")}
        description={t("admin.pharmacies.gpsUnavailable")}
        confirmLabel={t("admin.pharmacies.gpsClear")}
        tone="danger"
        loading={clearGps.isPending}
        onConfirm={handleClear}
      />
    </>
  );
}
