/**
 * Profile API — self-service wilaya preferences + pharmacy address.
 *
 * Mirrors backend /me/patient-profile and /me/pharmacist-profile. The
 * pharmacist endpoint carries the multi-wilaya targeting set AND the
 * self-editable `pharmacy_address` (1–300 chars, stripped) that flows
 * downstream to the patient YES-response privacy reveal and the
 * navigation-perk Google Maps URL.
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
  /** The pharmacy's street address (multi-line). Same bound as the
   *  registration form (1–300 chars, stripped). Always present on
   *  GET; the backend defaults to "" only for legacy rows that
   *  somehow pre-date the column (none should exist post-registration
   *  refactor). */
  pharmacy_address: string;
}

export interface PharmacistProfileUpdate {
  /** Replacement set; server requires ≥1 and ≤30 valid codes. */
  wilaya_codes: string[];
  /** Replacement pharmacy address; server requires 1–300 chars and
   *  strips leading/trailing whitespace before length validation.
   *  PUT = full state, so this field is always required. */
  pharmacy_address: string;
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
