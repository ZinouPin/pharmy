import { useEffect, useRef } from "react";
import L from "leaflet";

import "leaflet/dist/leaflet.css";
import { useI18n } from "@/i18n";

export interface GpsPoint {
  lat: number;
  lng: number;
}

export interface GpsMapPickerProps {
  /** Current selection (null = none yet). Controlled by the parent. */
  value: GpsPoint | null;
  onChange: (point: GpsPoint) => void;
}

// Default view: Algiers. Zoomed out when nothing is selected yet.
const DEFAULT_CENTER: [number, number] = [36.7538, 3.0588];
const PIN_HTML =
  '<div style="width:22px;height:22px;border-radius:9999px;' +
  "background:#dc2626;border:3px solid #ffffff;" +
  'box-shadow:0 1px 4px rgba(0,0,0,0.4);"></div>';

/**
 * Leaflet map picker (lazy-loaded by the GPS dialog so the ~150KB leaflet
 * bundle never ships on other pages). Click to place, drag to move.
 * OpenStreetMap tiles — no API key.
 */
export function GpsMapPicker({ value, onChange }: GpsMapPickerProps) {
  const { t } = useI18n();
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const appliedRef = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Create once.
  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, {
      center: value ? [value.lat, value.lng] : DEFAULT_CENTER,
      zoom: value ? 14 : 6,
      scrollWheelZoom: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      const point = { lat: e.latlng.lat, lng: e.latlng.lng };
      appliedRef.current = `${point.lat},${point.lng}`;
      onChangeRef.current(point);
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      appliedRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync the marker when the parent value changes (numeric inputs, reset).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!value) {
      markerRef.current?.remove();
      markerRef.current = null;
      appliedRef.current = null;
      return;
    }
    const key = `${value.lat},${value.lng}`;
    if (appliedRef.current === key) return;
    appliedRef.current = key;
    if (markerRef.current) {
      markerRef.current.setLatLng([value.lat, value.lng]);
    } else {
      const marker = L.marker([value.lat, value.lng], {
        draggable: true,
        icon: L.divIcon({
          className: "",
          html: PIN_HTML,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
      });
      marker.on("dragend", () => {
        const ll = marker.getLatLng();
        const point = { lat: ll.lat, lng: ll.lng };
        appliedRef.current = `${point.lat},${point.lng}`;
        onChangeRef.current(point);
      });
      marker.addTo(map);
      markerRef.current = marker;
    }
    map.setView([value.lat, value.lng], Math.max(map.getZoom(), 13));
  }, [value]);

  return (
    <div
      ref={elRef}
      role="application"
      aria-label={t("admin.pharmacies.gpsLocationLabel")}
      className="h-64 w-full overflow-hidden rounded-input border border-border"
    />
  );
}
