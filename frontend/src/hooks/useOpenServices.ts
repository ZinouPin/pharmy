/**
 * Open Services directory hooks (patient + pharmacist status + admin).
 *
 * Query keys go through the `keys.openServices` factory; every hook sets
 * `placeholderData: (prev) => prev` so refetches never flash skeletons
 * over already-loaded lists (same contract as the admin operations
 * hooks).
 */
import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { keys } from "@/api/keys";
import {
  adminOpenServicesApi,
  openServicesApi,
  type OpenEntryFilters,
  type OpenEntryKind,
  type OpenPharmacyFilters,
  type WeeklyPeriod,
} from "@/api/openServices";
import type { HttpError } from "@/api/client";
import { useI18n } from "@/i18n";

export function useOpenServicesPharmacies(
  filters: OpenPharmacyFilters,
  enabled: boolean,
) {
  return useQuery({
    queryKey: keys.openServices.pharmacies(filters),
    queryFn: () => openServicesApi.pharmacies(filters),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useOpenServicesEntries(
  filters: OpenEntryFilters,
  enabled: boolean,
) {
  return useQuery({
    queryKey: keys.openServices.entries(filters),
    queryFn: () => openServicesApi.entries(filters),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useAdminOpenEntries(filters: {
  kind?: OpenEntryKind;
  wilaya?: string;
}) {
  return useQuery({
    queryKey: keys.openServices.adminEntries(filters),
    queryFn: () => adminOpenServicesApi.listEntries(filters),
    placeholderData: (prev) => prev,
  });
}

export type OpenEntryMutationInput =
  | { mode: "create"; payload: Parameters<typeof adminOpenServicesApi.createEntry>[0] }
  | { mode: "update"; id: string; payload: Parameters<typeof adminOpenServicesApi.updateEntry>[1] };

export function useSaveOpenEntry() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OpenEntryMutationInput) =>
      input.mode === "create"
        ? adminOpenServicesApi.createEntry(input.payload)
        : adminOpenServicesApi.updateEntry(input.id, input.payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: keys.openServices.all,
        exact: false,
      });
      toast.success(t("openServices.adminSaved"));
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.adminSaveError"));
    },
  });
}

export function useDisableOpenEntry() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => adminOpenServicesApi.disableEntry(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: keys.openServices.all,
        exact: false,
      });
      toast.success(t("openServices.adminDisabled"));
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.adminSaveError"));
    },
  });
}

/* ------------------------- schedules (entries only) ------------------------- */

function invalidateOpenServices(queryClient: ReturnType<typeof useQueryClient>) {
  // Same prefix cascade as entry mutations (exact: false contract):
  // refreshes patient lists + admin rows + schedule views on this tab,
  // and the cross-tab bus replays it to sibling tabs.
  void queryClient.invalidateQueries({
    queryKey: keys.openServices.all,
    exact: false,
  });
}

export function useAdminOpenSchedule(entryId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.openServices.adminSchedule(entryId),
    queryFn: () => adminOpenServicesApi.getSchedule(entryId),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function usePatientEntrySchedule(entryId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.openServices.entrySchedule(entryId),
    queryFn: () => openServicesApi.entrySchedule(entryId),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useSaveOpenSchedule() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, periods }: { id: string; periods: WeeklyPeriod[] }) =>
      adminOpenServicesApi.replaceSchedule(id, periods),
    onSuccess: () => {
      invalidateOpenServices(queryClient);
      toast.success(t("openServices.scheduleSaved"));
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.scheduleSaveError"));
    },
  });
}

export function useAddOpenException() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      date,
      reason,
    }: {
      id: string;
      date: string;
      reason: "holiday" | "closure";
    }) => adminOpenServicesApi.addException(id, { date, reason }),
    onSuccess: () => {
      invalidateOpenServices(queryClient);
      toast.success(t("openServices.exceptionAdded"));
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.scheduleSaveError"));
    },
  });
}

export function useDeleteOpenException() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entryId, exceptionId }: { entryId: string; exceptionId: string }) =>
      adminOpenServicesApi.deleteException(entryId, exceptionId),
    onSuccess: () => {
      invalidateOpenServices(queryClient);
      toast.success(t("openServices.exceptionRemoved"));
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.scheduleSaveError"));
    },
  });
}

/* ---------------------------------- patient location ------------------------------ */

export type PatientLocationStatus =
  | "idle"
  | "locating"
  | "granted"
  | "denied"
  | "unavailable";

export interface PatientLocation {
  latitude: number;
  longitude: number;
}

/**
 * One-shot, opt-in browser geolocation for nearest-first sorting.
 * Never stored, never sent anywhere except as Open Services query
 * params. Graceful states drive the "alphabetical order" hint.
 */
export function usePatientLocation() {
  const [status, setStatus] = useState<PatientLocationStatus>("idle");
  const [coords, setCoords] = useState<PatientLocation | null>(null);

  const request = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      return;
    }
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setStatus("granted");
      },
      (err) => {
        setStatus(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  }, []);

  return { status, coords, request };
}
