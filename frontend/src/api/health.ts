/**
 * Health-check client (F5.9).
 *
 * The /health/* endpoints are PUBLIC infrastructure probes (no auth) and live
 * at the backend ROOT (no /api prefix). They must NOT go through the
 * authenticated business API client (@/api/client) because:
 *   - they carry no Bearer token,
 *   - they must not trigger the global 401/403 logout/maintenance logic,
 *   - they belong to the operational surface, not the REST API.
 *
 * This is a deliberately separate, minimal axios instance with no
 * interceptors. Failures are surfaced to the caller (the System page) to
 * handle locally.
 *
 * NOTE: in dev, Vite proxies /health/* to the backend (see vite.config.ts).
 * In production the frontend and API share an origin, so /health/* resolves
 * to the backend directly.
 */
import axios from "axios";

/** Liveness probe body (GET /health/live). */
export interface HealthLive {
  status: string;
  scheduler: string;
}

/** Single readiness check value (string status / migration head / etc). */
export type HealthCheckValue = string;

/** Readiness probe body (GET /health/ready). HTTP 200 when ok, 503 when degraded. */
export interface HealthReady {
  status: string;
  checks: {
    database: HealthCheckValue;
    migrations: HealthCheckValue;
    scheduler: HealthCheckValue;
    retention: HealthCheckValue;
  };
}

/** Bare axios instance: no baseURL (absolute /health paths), no interceptors. */
export const healthClient = axios.create({
  timeout: 8_000,
  headers: { Accept: "application/json" },
});

/** GET /health/live — process liveness + scheduler state. Never touches the DB. */
export async function getLive(): Promise<HealthLive> {
  const { data } = await healthClient.get<HealthLive>("/health/live");
  return data;
}

/**
 * GET /health/ready — readiness (DB SELECT 1, migration head, scheduler).
 * Returns 503 when degraded; axios rejects on non-2xx, so we wrap to always
 * resolve with the body (the caller reads `status` to know degraded state).
 */
export async function getReady(): Promise<HealthReady> {
  try {
    const { data } = await healthClient.get<HealthReady>("/health/ready");
    return data;
  } catch (err) {
    // A 503 still carries the readiness body; surface it rather than reject.
    const body = (err as { response?: { data?: HealthReady } }).response?.data;
    if (body) return body;
    throw err;
  }
}
