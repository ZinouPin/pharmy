/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL for all API requests (e.g. "/api" or "https://api.example.com"). */
  readonly VITE_API_URL: string;
  /** Public application name. */
  readonly VITE_APP_NAME: string;
  /** Sentry DSN; presence enables error reporting. */
  readonly VITE_SENTRY_DSN?: string;
  /** Sentry environment tag (defaults to "development"). */
  readonly VITE_SENTRY_ENVIRONMENT?: string;
  /** Controls whether Prescription functionality is available. */
  readonly VITE_PRESCRIPTION_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
