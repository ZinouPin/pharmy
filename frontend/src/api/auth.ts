/**
 * Auth API (F1.4). Mirrors backend /auth/* endpoints.
 *
 * Pharmacist registration is multipart/form-data (proof document upload).
 */
import { http } from "@/api/client";
import type { AxiosRequestConfig } from "axios";
import type { TokenResponse, User, UserRole } from "@/types/domain";

export interface PatientRegisterPayload {
  name: string;
  phone: string;
  password: string;
  role: Extract<UserRole, "patient" | "pharmacist">;
}

export interface PharmacistRegisterPayload {
  name: string;
  phone: string;
  password: string;
  pharmacy_name: string;
  pharmacy_address: string;
  /** Wilaya codes the pharmacist wants to receive requests from.
   *  Server enforces at least one and validates each against the
   *  canonical 69-code list. */
  wilaya_codes: string[];
  proof_document: File;
}

export const authApi = {
  /** POST /auth/register — JSON body. Returns the new user (status active|pending). */
  register(payload: PatientRegisterPayload): Promise<User> {
    return http<User>({
      method: "POST",
      url: "/auth/register",
      data: payload,
    });
  },

  /** POST /auth/register/pharmacist — multipart/form-data with proof file. */
  registerPharmacist(payload: PharmacistRegisterPayload): Promise<User> {
    const form = new FormData();
    form.set("name", payload.name);
    form.set("phone", payload.phone);
    form.set("password", payload.password);
    form.set("pharmacy_name", payload.pharmacy_name);
    form.set("pharmacy_address", payload.pharmacy_address);
    // ``wilaya_codes`` is sent as repeated form fields so FastAPI
    // collects them into a ``list[str]``. ``form.append`` (not
    // ``form.set``) is required to keep every code, not just the last.
    for (const code of payload.wilaya_codes) {
      form.append("wilaya_codes", code);
    }
    form.set("proof_document", payload.proof_document);
    // P1-8 fix: do NOT pass a Content-Type header. Setting
    // ``Content-Type: multipart/form-data`` WITHOUT a boundary omits
    // the delimiter the backend needs to find part boundaries; the
    // codebase's own ``upload.ts`` documents this exact anti-pattern.
    // axios + the browser's XHR will inject the correct
    // ``multipart/form-data; boundary=...`` automatically when given
    // a FormData body and no Content-Type. The two API modules MUST
    // agree — upload.ts omits the header; this module now does too.
    return http<User>({
      method: "POST",
      url: "/auth/register/pharmacist",
      data: form,
    });
  },

  /**
   * POST /auth/login — JSON {phone,password,remember} -> {access_token}.
   * `remember=false` issues a session-only refresh cookie (dies with the
   * browser); `true` (default) persists it per REFRESH_TOKEN_EXPIRE_DAYS.
   */
  login(phone: string, password: string, remember = true): Promise<TokenResponse> {
    return http<TokenResponse>({
      method: "POST",
      url: "/auth/login",
      data: { phone, password, remember },
    });
  },

  /** POST /auth/logout — revokes the current refresh session. */
  logout(): Promise<{ detail: string }> {
    return http<{ detail: string }>({
      method: "POST",
      url: "/auth/logout",
    });
  },

  /** POST /auth/logout-all — invalidates every outstanding token + all refresh sessions. */
  logoutAll(): Promise<{ detail: string }> {
    return http<{ detail: string }>({
      method: "POST",
      url: "/auth/logout-all",
    });
  },

  /** GET /auth/me — return the current authenticated user (id, name, phone, role, status, created_at). */
  me(config?: AxiosRequestConfig): Promise<User> {
    return http<User>({ method: "GET", url: "/auth/me", ...config });
  },
} as const;
