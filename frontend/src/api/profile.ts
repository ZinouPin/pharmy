/**
 * Profile API — self-service wilaya preferences.
 *
 * Mirrors backend /me/patient-profile and /me/pharmacist-profile. These
 * endpoints return ONLY the wilaya-related fields (identity still flows
 * through the auth bootstrap). Patients store a single default wilaya;
 * pharmacists store the multi-wilaya set that scopes their feed.
 */
import { http } from "@/api/client";

export interface PatientProfile {
  /** The patient's saved default wilaya code, or null if unset. */
  default_wilaya_code: string | null;
}

export interface PatientProfileUpdate {
  /** A valid 2-digit code, or null to clear the preference. */
  default_wilaya_code: string | null;
}

export interface PharmacistProfile {
  /** The pharmacist's targeted wilayas as a clean list (never null). */
  wilaya_codes: string[];
}

export interface PharmacistProfileUpdate {
  /** Replacement set; server requires ≥1 and ≤30 valid codes. */
  wilaya_codes: string[];
}

export const profileApi = {
  /** GET /me/patient-profile */
  getPatientProfile(): Promise<PatientProfile> {
    return http<PatientProfile>({ method: "GET", url: "/me/patient-profile" });
  },

  /** PUT /me/patient-profile */
  updatePatientProfile(payload: PatientProfileUpdate): Promise<PatientProfile> {
    return http<PatientProfile>({
      method: "PUT",
      url: "/me/patient-profile",
      data: payload,
    });
  },

  /** GET /me/pharmacist-profile */
  getPharmacistProfile(): Promise<PharmacistProfile> {
    return http<PharmacistProfile>({
      method: "GET",
      url: "/me/pharmacist-profile",
    });
  },

  /** PUT /me/pharmacist-profile */
  updatePharmacistProfile(
    payload: PharmacistProfileUpdate,
  ): Promise<PharmacistProfile> {
    return http<PharmacistProfile>({
      method: "PUT",
      url: "/me/pharmacist-profile",
      data: payload,
    });
  },
};
