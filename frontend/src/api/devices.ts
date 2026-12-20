/** Native device-token API. Mirrors /devices (Android FCM / Windows WNS). */
import { http } from "@/api/client";

export type NativePlatform = "android" | "windows";

export interface DeviceRegisterPayload {
  platform: NativePlatform;
  token: string;
  app_version?: string;
}

export interface DeviceRead {
  id: string;
  platform: string;
  created_at: string;
}

export const devicesApi = {
  /** POST /devices — idempotent on token (moves ownership, never duplicates). */
  register(payload: DeviceRegisterPayload): Promise<DeviceRead> {
    return http<DeviceRead>({ method: "POST", url: "/devices", data: payload });
  },

  /** DELETE /devices — remove one token (logout, reinstall, revoke). */
  unregister(token: string): Promise<void> {
    return http<void>({ method: "DELETE", url: "/devices", data: { token } });
  },

  /** GET /devices — own registrations (tokens are never echoed back). */
  list(): Promise<DeviceRead[]> {
    return http<DeviceRead[]>({ method: "GET", url: "/devices" });
  },
} as const;
