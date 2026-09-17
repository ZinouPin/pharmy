/**
 * Axios HTTP client + interceptors (F1.4).
 *
 * Contract:
 *  - baseURL:    VITE_API_URL (default "/api")
 *  - Auth:       Bearer token read from tokenStore (sync) on every request.
 *  - 401:        try a silent refresh first; on failure, clear token + show dialog.
 *  - 403:        route to access-denied, except for known status signals.
 *  - 503:        redirect to /maintenance for non-admin traffic.
 *  - 5xx other:  rethrow; UI shows a toast with the request_id.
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

declare module "axios" {
  export interface AxiosRequestConfig {
    _silent?: boolean;
    /** Prevents the refresh interceptor from retrying this request. */
    _retry?: boolean;
    /** Prevents the refresh interceptor from attempting a refresh for this 401. */
    _noRefresh?: boolean;
  }
}

export const api: AxiosInstance = axios.create({
  baseURL,
  timeout: 20_000,
  headers: { Accept: "application/json" },
});

/* ------------------------------------------- handler registry (DI) */

export interface HttpHandlers {
  onUnauthorized: (error: HttpError) => void;
  onForbidden: (error: HttpError) => void;
  onMaintenance: (error: HttpError) => void;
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

export class HttpError extends Error {
  readonly status: number;
  readonly requestId?: string;
  readonly payload?: ApiErrorPayload;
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

function normalize(error: AxiosError): HttpError {
  return toHttpError(error);
}

/* ------------------------------------------------ refresh single-flight */

let refreshPromise: Promise<string | null> | null = null;

/**
 * Attempt a silent token refresh by POST /auth/refresh (cookie-sent).
 * Returns the new access token, or null if refresh failed.
 */
async function attemptRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const resp = await api.post<{ access_token: string; token_type: string }>(
        "/auth/refresh",
        {},
        {
          _silent: true,
          _noRefresh: true,
          // The HttpOnly cookie is sent automatically by the browser.
          withCredentials: true,
        },
      );
      const newToken = resp.data.access_token;
      tokenStore.set(newToken);
      return newToken;
    } catch {
      tokenStore.clear();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/**
 * Public wrapper for the boot sequence: try to mint an access token from
 * the HttpOnly refresh cookie (Remember-me ON). Resolves with the token,
 * or null when there is no usable cookie. Never throws.
 */
export function trySilentRefresh(): Promise<string | null> {
  return attemptRefresh();
}

/* ------------------------------------------------- request interceptor */

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (!config.headers.has("Authorization")) {
    const token = tokenStore.get();
    if (token) {
      config.headers.set("Authorization", `Bearer ${token}`);
    }
  }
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

const AUTH_ENDPOINTS = ["/auth/login", "/auth/login/oauth", "/auth/refresh"];

function isAuthCall(url: string | undefined): boolean {
  return !!url && AUTH_ENDPOINTS.some((e) => url.includes(e));
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const httpError = normalize(error);
    const url = error.config?.url;
    const silent = error.config?._silent === true;
    const retry = error.config?._retry === true;
    const noRefresh = error.config?._noRefresh === true;

    // 401 — token expired/invalid.
    if (httpError.status === 401) {
      // Auth calls that fail must not trigger refresh (would loop).
      if (isAuthCall(url) || silent) {
        return Promise.reject(httpError);
      }

      // Already retried once after a refresh — give up.
      if (retry) {
        tokenStore.clear();
        handlers.onUnauthorized(httpError);
        return Promise.reject(httpError);
      }

      // Attempt a silent refresh.
      if (!noRefresh) {
        const newToken = await attemptRefresh();
        if (newToken && error.config) {
          // Retry the original request with the new token.
          error.config._retry = true;
          error.config.headers.set("Authorization", `Bearer ${newToken}`);
          return api.request(error.config);
        }
      }

      // Refresh failed — session is truly expired.
      tokenStore.clear();
      handlers.onUnauthorized(httpError);
      return Promise.reject(httpError);
    }

    // 503 — maintenance mode.
    if (httpError.status === 503) {
      if (!silent) handlers.onMaintenance(httpError);
      return Promise.reject(httpError);
    }

    // 403 — forbidden.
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

export async function http<T>(
  config: AxiosRequestConfig,
): Promise<T> {
  const response = await api.request<T>(config);
  return response.data;
}
