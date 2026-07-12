/**
 * Axios HTTP client + interceptors (F1.4).
 *
 * Contract:
 *  - baseURL:    VITE_API_URL (default "/api")
 *  - Auth:       Bearer token read from tokenStore (sync) on every request.
 *  - 401:        clear token + redirect to /login (unless the call WAS login)
 *  - 403:        route to access-denied, except for known status signals
 *                ("Account suspended", "Pharmacist account not approved") which
 *                are surfaced for the UI to handle role/status gating.
 *  - 503:        redirect to /maintenance for non-admin traffic.
 *  - 5xx other:  rethrow; UI shows a toast with the request_id.
 *
 * Side effects (navigation, logout, toasts) are delegated to a runtime
 * `HttpHandlers` registry that the app wires up at boot. This keeps the client
 * free of React/router imports (no circular deps) and testable in isolation.
 */
import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from "axios";

import { tokenStore } from "@/auth/tokenStore";
import type { ApiErrorPayload } from "@/types/domain";

const baseURL = import.meta.env.VITE_API_URL ?? "/api";

/**
 * Internal request flag. When true, the response interceptor skips its global
 * side effects (onUnauthorized / onForbidden / onServerError) for that request
 * and just rejects with HttpError for the caller to handle.
 *
 * Used by role-resolution probes: a wrong-role probe legitimately returns 403,
 * which is NOT a real "permission denied" and must not fire a toast.
 */
declare module "axios" {
  export interface AxiosRequestConfig {
    _silent?: boolean;
  }
}

export const api: AxiosInstance = axios.create({
  baseURL,
  timeout: 20_000,
  headers: { Accept: "application/json" },
});

/* ------------------------------------------- handler registry (DI) */

export interface HttpHandlers {
  /** Called when a request fails with 401 (token invalid/expired). */
  onUnauthorized: (error: HttpError) => void;
  /** Called when a request fails with 403 for reasons other than status gating. */
  onForbidden: (error: HttpError) => void;
  /** Called when the platform is in maintenance mode (503). */
  onMaintenance: (error: HttpError) => void;
  /** Called for any other network/server error; may show a toast. */
  onServerError: (error: HttpError) => void;
}

const noop = () => {};

let handlers: HttpHandlers = {
  onUnauthorized: noop,
  onForbidden: noop,
  onMaintenance: noop,
  onServerError: noop,
};

/** Install runtime handlers. Called once from App bootstrap. */
export function configureHttp(next: Partial<HttpHandlers>): void {
  handlers = { ...handlers, ...next };
}

/* ----------------------------------------------------------- error type */

/** Normalized HTTP error surfaced to the UI. */
export class HttpError extends Error {
  readonly status: number;
  readonly requestId?: string;
  readonly payload?: ApiErrorPayload;
  /** True if the request was retried/is unrecoverable (e.g. network). */
  readonly isNetwork: boolean;

  constructor(
    message: string,
    opts: {
      status: number;
      requestId?: string;
      payload?: ApiErrorPayload;
      isNetwork?: boolean;
    },
  ) {
    super(message);
    this.name = "HttpError";
    this.status = opts.status;
    this.requestId = opts.requestId;
    this.payload = opts.payload;
    this.isNetwork = opts.isNetwork ?? false;
  }
}

/** Extract a normalized error from any thrown value (axios or unknown). */
export function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof AxiosError) {
    const status = err.response?.status ?? 0;
    const payload = err.response?.data as ApiErrorPayload | undefined;
    const requestId =
      (err.response?.headers?.["x-request-id"] as string | undefined) ??
      payload?.request_id;
    const detail = payload?.detail ?? err.message;
    return new HttpError(detail, { status, requestId, payload, isNetwork: !err.response });
  }
  return new HttpError(
    err instanceof Error ? err.message : "Unknown error",
    { status: 0, isNetwork: true },
  );
}

/* ----------------------------------------------- response normalization */

function normalize(error: AxiosError): HttpError {
  return toHttpError(error);
}

/* ------------------------------------------------- request interceptor */

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  // Only attach the stored token if the caller hasn't set one explicitly.
  // resolveCurrentUser() probes a freshly-obtained token BEFORE it's persisted
  // to the store, so it passes the token per-request; we must not overwrite it.
  if (!config.headers.has("Authorization")) {
    const token = tokenStore.get();
    if (token) {
      config.headers.set("Authorization", `Bearer ${token}`);
    }
  }
  // Attach a per-request id for support correlation (backend echoes it).
  if (!config.headers.has("X-Request-ID")) {
    let uuid: string;
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      uuid = crypto.randomUUID();
    } else {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      uuid = `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }
    config.headers.set("X-Request-ID", uuid);
  }
  return config;
});

/* ------------------------------------------------ response interceptor */

// Endpoints that should NOT trigger a global 401 -> /login redirect, because
// they are the authentication calls themselves.
const AUTH_ENDPOINTS = ["/auth/login", "/auth/login/oauth"];

function isAuthCall(url: string | undefined): boolean {
  return !!url && AUTH_ENDPOINTS.some((e) => url.includes(e));
}

api.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const httpError = normalize(error);
    const url = error.config?.url;
    const silent = error.config?._silent === true;

    // 401 — token missing/invalid/expired (except the login call itself).
    if (httpError.status === 401) {
      // Silent requests (e.g. role probes) skip the global redirect/clear side
      // effect; the caller handles it. Non-silent auth-path behaviour unchanged.
      if (!isAuthCall(url) && !silent) {
        tokenStore.clear();
        handlers.onUnauthorized(httpError);
      }
      return Promise.reject(httpError);
    }

    // 503 — maintenance mode (non-admin UIs leave the app).
    if (httpError.status === 503) {
      if (!silent) handlers.onMaintenance(httpError);
      return Promise.reject(httpError);
    }

    // 403 — forbidden. Status-gating signals (suspended / not-approved) are
    // surfaced to the caller; everything else routes to access-denied.
    // Silent requests (role-resolution probes) skip the global handler.
    if (httpError.status === 403) {
      if (!silent) handlers.onForbidden(httpError);
      return Promise.reject(httpError);
    }

    // Everything else (network, 4xx, 5xx).
    if (!silent && (httpError.isNetwork || httpError.status >= 500)) {
      handlers.onServerError(httpError);
    }
    return Promise.reject(httpError);
  },
);

/* ------------------------------------------------- typed request helper */

/** Convenience wrapper that returns response.data typed, throwing HttpError. */
export async function http<T>(
  config: AxiosRequestConfig,
): Promise<T> {
  const response = await api.request<T>(config);
  return response.data;
}
