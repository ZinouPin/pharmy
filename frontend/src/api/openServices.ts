import { http } from "@/api/client";

export interface OpenStatus {
  is_open: boolean;
}

export interface PresenceHeartbeat {
  is_open: boolean;
  last_seen_at: string;
}

export interface OpenPharmacy {
  pharmacy_name: string;
  phone: string | null;
  pharmacy_address: string;
  distance_km: number | null;
  directions_url: string | null;
}

export type OpenEntryKind = "dentist" | "doctor" | "clinic";

/**
 * Evaluated schedule state (Africa/Algiers wall-clock). Present on every
 * patient entry row; pharmacies never carry these fields.
 */
export interface OpenEntryScheduleState {
  is_currently_open: boolean;
  /** "HH:MM" Algiers time of the active period's end, when open. */
  closes_at: string | null;
  /** Open with ≤ 60 minutes remaining in the active period. */
  closes_soon: boolean;
  /** "HH:MM" Algiers time of the next period start, when closed. */
  next_opening_time: string | null;
  /** 0=Monday … 6=Sunday. */
  next_opening_weekday: number | null;
  next_opening_today: boolean;
  next_opening_tomorrow: boolean;
  /** 'holiday' | 'closure' when closed by a schedule exception. */
  closure_reason: "holiday" | "closure" | null;
}

export interface OpenEntryPatient extends OpenEntryScheduleState {
  id: string;
  kind: OpenEntryKind;
  name: string;
  phone: string;
  specialty: string | null;
  clinic_name: string | null;
  description: string | null;
  address: string;
  wilaya_code: string;
  distance_km: number | null;
  directions_url: string | null;
}

/** One weekly opening interval (wall-clock Africa/Algiers "HH:MM"). */
export interface WeeklyPeriod {
  /** 0=Monday … 6=Sunday. */
  weekday: number;
  opens: string;
  closes: string;
}

export interface ScheduleException {
  id: string;
  /** ISO date (Algiers calendar day). Row presence = closed all day. */
  date: string;
  reason: "holiday" | "closure";
}

export interface WeeklySchedule {
  periods: WeeklyPeriod[];
  exceptions: ScheduleException[];
}

export interface PatientSchedule {
  periods: WeeklyPeriod[];
}

export interface OpenEntryAdmin
  extends Omit<OpenEntryPatient, keyof OpenEntryScheduleState> {
  gps_latitude: number | null;
  gps_longitude: number | null;
  is_open: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface OpenEntryCreatePayload {
  kind: OpenEntryKind;
  name: string;
  phone: string;
  specialty?: string | null;
  clinic_name?: string | null;
  description?: string | null;
  address: string;
  gps_latitude?: number | null;
  gps_longitude?: number | null;
  wilaya_code: string;
  is_open?: boolean;
}

export type OpenEntryUpdatePayload = Partial<OpenEntryCreatePayload> & {
  is_active?: boolean;
};

export interface OpenPharmacyFilters {
  wilaya: string;
  patientLatitude?: number;
  patientLongitude?: number;
  search?: string;
}

export interface OpenEntryFilters {
  kind?: OpenEntryKind;
  wilaya?: string;
  search?: string;
  patientLatitude?: number;
  patientLongitude?: number;
}

function locationParams(filters: { patientLatitude?: number; patientLongitude?: number }) {
  return {
    ...(filters.patientLatitude !== undefined && filters.patientLongitude !== undefined
      ? { patient_latitude: filters.patientLatitude, patient_longitude: filters.patientLongitude }
      : {}),
  };
}

export const presenceApi = {
  heartbeat: () =>
    http<PresenceHeartbeat>({ url: "/me/presence/heartbeat", method: "POST", _silent: true }),
  markOffline: () =>
    http<OpenStatus>({ url: "/me/presence/offline", method: "POST", _silent: true }),
  getOpenStatus: () => http<OpenStatus>({ url: "/me/open-status", method: "GET", _silent: true }),
  setOpenStatus: (isOpen: boolean) =>
    http<OpenStatus>({ url: "/me/open-status", method: "PUT", data: { is_open: isOpen } }),
};

export const openServicesApi = {
  pharmacies: (filters: OpenPharmacyFilters) =>
    http<OpenPharmacy[]>({
      url: "/open-services/pharmacies",
      method: "GET",
      params: { wilaya: filters.wilaya, search: filters.search, ...locationParams(filters) },
    }),
  entries: (filters: OpenEntryFilters) =>
    http<OpenEntryPatient[]>({
      url: "/open-services/entries",
      method: "GET",
      params: {
        kind: filters.kind,
        wilaya: filters.wilaya,
        search: filters.search,
        ...locationParams(filters),
      },
    }),
  entrySchedule: (id: string) =>
    http<PatientSchedule>({
      url: `/open-services/entries/${id}/schedule`,
      method: "GET",
    }),
};

export const adminOpenServicesApi = {
  listEntries: (filters: { kind?: OpenEntryKind; wilaya?: string }) =>
    http<OpenEntryAdmin[]>({
      url: "/admin/open-services/entries",
      method: "GET",
      params: { kind: filters.kind, wilaya: filters.wilaya },
    }),
  createEntry: (payload: OpenEntryCreatePayload) =>
    http<OpenEntryAdmin>({ url: "/admin/open-services/entries", method: "POST", data: payload }),
  updateEntry: (id: string, payload: OpenEntryUpdatePayload) =>
    http<OpenEntryAdmin>({ url: `/admin/open-services/entries/${id}`, method: "PATCH", data: payload }),
  disableEntry: (id: string) =>
    http<OpenEntryAdmin>({ url: `/admin/open-services/entries/${id}`, method: "DELETE" }),
  getSchedule: (id: string) =>
    http<WeeklySchedule>({ url: `/admin/open-services/entries/${id}/schedule`, method: "GET" }),
  replaceSchedule: (id: string, periods: WeeklyPeriod[]) =>
    http<WeeklySchedule>({
      url: `/admin/open-services/entries/${id}/schedule`,
      method: "PUT",
      data: { periods },
    }),
  addException: (id: string, payload: { date: string; reason: "holiday" | "closure" }) =>
    http<ScheduleException>({
      url: `/admin/open-services/entries/${id}/exceptions`,
      method: "POST",
      data: payload,
    }),
  deleteException: (entryId: string, exceptionId: string) =>
    http<ScheduleException>({
      url: `/admin/open-services/entries/${entryId}/exceptions/${exceptionId}`,
      method: "DELETE",
    }),
};
