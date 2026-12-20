/**
 * Centralized React Query key factory (F1.7).
 *
 * Keys are hierarchical & serializable so invalidation can be scoped:
 *   queryClient.invalidateQueries({ queryKey: keys.requests.all });
 *   queryClient.invalidateQueries({ queryKey: keys.requests.detail(id) });
 *
 * Convention: [resource, sub?, params?]. Params objects must be stable
 * (same shape / value order) — pass them via hooks, not ad-hoc.
 */
import type {
  RequestStatus,
  UserRole,
  UserStatus,
} from "@/types/domain";

export const keys = {
  /* session bootstrap — used to validate the stored token */
  session: ["session"] as const,

  /* self-service profile (wilaya preferences) */
  profile: {
    all: ["profile"] as const,
    patient: () => ["profile", "patient"] as const,
    pharmacist: () => ["profile", "pharmacist"] as const,
  },

  /* dashboards (also serve as /auth/me bootstrap) */
  dashboard: {
    patient: () => ["dashboard", "patient"] as const,
    pharmacist: () => ["dashboard", "pharmacist"] as const,
    admin: () => ["dashboard", "admin"] as const,
  },

  analytics: {
    patient: () => ["analytics", "patient"] as const,
    pharmacist: () => ["analytics", "pharmacist"] as const,
  },

  /* public infra probes (F5.9) — isolated healthClient, no auth */
  health: {
    all: ["health"] as const,
    live: () => ["health", "live"] as const,
    ready: () => ["health", "ready"] as const,
  },

  /* medication requests */
  requests: {
    all: ["requests"] as const,
    feed: (page: number, pageSize: number) =>
      ["requests", "feed", { page, pageSize }] as const,
    active: () => ["requests", "active"] as const,
    search: (params: {
      search?: string;
      status?: RequestStatus;
      created_after?: string;
      created_before?: string;
      limit?: number;
      offset?: number;
    }) => ["requests", "search", params] as const,
    mine: () => ["requests", "mine"] as const,
    history: (role: "patient" | "pharmacist") =>
      ["requests", "history", role] as const,
    detail: (id: string) => ["requests", "detail", id] as const,
    responses: (id: string) => ["requests", "responses", id] as const,
    /**
     * Pharmacist feed-detail item (privacy-safe). Sourced from GET
     * /requests/search, keyed by request id (the pharmacist's view, distinct
     * from the patient-owned keys.requests.detail).
     */
    pharmacistDetail: (id: string) => ["requests", "pharmacist", "detail", id] as const,
  },

  /* pharmacy responses */
  responses: {
    all: ["responses"] as const,
    /** Pharmacist history (GET /responses/history). */
    pharmacistHistory: () => ["responses", "history", "pharmacist"] as const,
    /**
     * The pharmacist's own response to a request, tracked client-side from
     * successful POST /responses/{id} calls (GET /responses/history does not
     * return the per-response YES/NO). Used for duplicate-prevention UX.
     */
    myResponse: (requestId: string) =>
      ["responses", "mine", requestId] as const,
    detail: (id: string) => ["responses", "detail", id] as const,
    forRequest: (requestId: string) =>
      ["responses", "request", requestId] as const,
  },

  /* notifications */
  notifications: {
    all: ["notifications"] as const,
    list: (limit: number, offset: number) =>
      ["notifications", "list", { limit, offset }] as const,
    unreadCount: () => ["notifications", "unread-count"] as const,
  },

  exchange: {
    all: ["exchange"] as const,
    marketplace: (params: Record<string,any>) => ["exchange","marketplace", params] as const,
    my: (params: Record<string,any>) => ["exchange","my", params] as const,
    detail: (id:string) => ["exchange","detail", id] as const,
    offers: (id:string) => ["exchange","offers", id] as const,
  },

  /* open services directory */
  openServices: {
    all: ["open-services"] as const,
    status: () => ["open-services", "status"] as const,
    pharmacies: (filters: {
      wilaya: string;
      patientLatitude?: number;
      patientLongitude?: number;
      search?: string;
    }) => ["open-services", "pharmacies", filters] as const,
    entries: (filters: {
      kind?: string;
      wilaya?: string;
      search?: string;
      patientLatitude?: number;
      patientLongitude?: number;
    }) => ["open-services", "entries", filters] as const,
    adminEntries: (filters: { kind?: string; wilaya?: string }) =>
      ["open-services", "admin", "entries", filters] as const,
    entrySchedule: (id: string) =>
      ["open-services", "entries", id, "schedule"] as const,
    adminSchedule: (id: string) =>
      ["open-services", "admin", "entries", id, "schedule"] as const,
  },

  /* admin */
  admin: {
    dashboard: () => ["admin", "dashboard"] as const,
    pendingPharmacists: () => ["admin", "pharmacists", "pending"] as const,
    users: (filters: {
      role?: UserRole;
      status?: UserStatus;
      limit: number;
      offset: number;
    }) => ["admin", "users", filters] as const,
    userDetail: (id: string) => ["admin", "users", "detail", id] as const,
    /** Pharmacist detail (F5.3) — composed from pending-list + /admin/users/{id}. */
    pharmacistDetail: (id: string) => ["admin", "pharmacists", "detail", id] as const,
    auditLogs: (limit: number, offset: number) =>
      ["admin", "audit-logs", { limit, offset }] as const,
    maintenance: () => ["admin", "maintenance"] as const,
    pharmacies: (params?: {
      perk?: boolean;
      limit?: number;
      offset?: number;
    }) => ["admin", "pharmacies", params] as const,
    photoPurgeImpact: () => ["admin", "photo-purge", "impact"] as const,
    photosPreview: (params: {
      scope?: string;
      offset?: number;
      limit?: number;
    }) => ["admin", "photos", "preview", params] as const,
    manualReviews: (limit: number, offset: number) =>
      ["admin", "manual-reviews", { limit, offset }] as const,
    manualReviewDetail: (id: string) =>
      ["admin", "manual-reviews", "detail", id] as const,
    complianceReviews: (limit: number, offset: number) =>
      ["admin", "compliance-reviews", { limit, offset }] as const,
    complianceReviewDetail: (id: string) =>
      ["admin", "compliance-reviews", "detail", id] as const,
    /**
     * Operations & Analytics Dashboard (F10). The `all` prefix is the
     * invalidation target — every page-level key under it must be
     * refreshed when the underlying data changes. Per AGENTS.md, all
     * callers MUST pass `exact: false` when invalidating this prefix
     * (React Query v5 defaults to `exact: true`, which would silently
     * no-op).
     */
    operations: {
      all: ["admin", "operations"] as const,
      dashboard: (filters: {
        dateFrom?: string;
        dateTo?: string;
      }) => ["admin", "operations", "dashboard", filters] as const,
      requests: (filters: {
        requestType?: "prescription" | "medication";
        statuses?: string[];
        pharmacyId?: string;
        dateFrom?: string;
        dateTo?: string;
        search?: string;
        sort?: "created_at_desc" | "created_at_asc" | "status_asc";
        limit: number;
        offset: number;
      }) => ["admin", "operations", "requests", filters] as const,
      requestDetail: (id: string) =>
        ["admin", "operations", "requests", "detail", id] as const,
      topPharmacies: (filters: {
        dateFrom?: string;
        dateTo?: string;
        sortBy?: "volume" | "fulfillment_rate" | "speed" | "acceptance_rate";
        limit: number;
      }) => ["admin", "operations", "pharmacies", filters] as const,
      events: (filters: {
        kinds?: string[];
        requestType?: "prescription" | "medication";
        pharmacyId?: string;
        dateFrom?: string;
        dateTo?: string;
        aiOnly?: boolean;
        complianceOnly?: boolean;
        cursor?: string;
        limit: number;
      }) => ["admin", "operations", "events", filters] as const,
      health: () => ["admin", "operations", "health"] as const,
    },
  },
} as const;
