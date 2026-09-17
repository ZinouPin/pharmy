/**
 * Profile hooks (wilaya preferences) — React Query wrappers around the
 * /me/patient-profile and /me/pharmacist-profile endpoints.
 *
 * Read hooks are enabled only for the matching role (a pharmacist
 * mounting <PatientProfileCard/> would otherwise fire a 403 query).
 * Mutations invalidate the profile key and broadcast a cross-tab
 * invalidation so other open tabs pick up the change. The pharmacist
 * mutation also invalidates the requests feed keys, because changing
 * the targeted wilayas re-scopes which requests the pharmacist sees.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { keys, profileApi } from "@/api";
import type { HttpError } from "@/api/client";
import type {
  PatientProfileUpdate,
  PharmacistProfileUpdate,
} from "@/api/profile";
import type { UserRole } from "@/types/domain";
import { bus } from "@/lib/crossTab";

/* ------------------------------- Patient -------------------------------- */

export function usePatientProfile(role: UserRole | null | undefined) {
  return useQuery({
    queryKey: keys.profile.patient(),
    queryFn: () => profileApi.getPatientProfile(),
    enabled: role === "patient",
    staleTime: 0,
    refetchOnMount: true,
  });
}

export function useUpdatePatientProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PatientProfileUpdate) => profileApi.updatePatientProfile(input),
    onSuccess: (data) => {
      queryClient.setQueryData(keys.profile.patient(), data);
      void queryClient.invalidateQueries({ queryKey: keys.profile.patient() });
      bus.emit([keys.profile.all]);
    },
    onError: (error: HttpError) => {
      toast.error(error.message || "Couldn't save your wilaya preference.");
    },
  });
}

/* ------------------------------ Pharmacist ------------------------------ */

export function usePharmacistProfile(
  role: UserRole | null | undefined,
  status?: string | null,
) {
  return useQuery({
    queryKey: keys.profile.pharmacist(),
    queryFn: () => profileApi.getPharmacistProfile(),
    enabled: role === "pharmacist" && status === "approved",
    staleTime: 0,
    refetchOnMount: true,
  });
}

export function useUpdatePharmacistProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PharmacistProfileUpdate) => profileApi.updatePharmacistProfile(input),
    onSuccess: (data) => {
      queryClient.setQueryData(keys.profile.pharmacist(), data);
      void queryClient.invalidateQueries({ queryKey: keys.profile.pharmacist() });
      // Changing the targeted wilayas re-scopes the feed, analytics, and
      // notifications — invalidate everything that depends on the
      // pharmacist's view of requests.
      bus.emit([
        keys.profile.all,
        keys.requests.all,
        keys.responses.pharmacistHistory(),
        keys.analytics.pharmacist(),
        keys.notifications.all,
      ]);
    },
    onError: (error: HttpError) => {
      toast.error(error.message || "Couldn't save your wilaya preference.");
    },
  });
}
