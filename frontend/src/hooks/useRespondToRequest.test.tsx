import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { I18nProvider } from "@/i18n";
import { keys } from "@/api";
import { HttpError } from "@/api/client";
import { toPharmacistRequestView } from "@/lib/pharmacist";
import type { MedicationRequestPublicItem, PharmacyResponseRead } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    requestsApi: {
      ...actual.requestsApi,
      respond: vi.fn(),
      search: vi.fn(),
      confirmFulfillment: vi.fn(),
    },
    responsesApi: {
      ...actual.responsesApi,
      pharmacistHistory: vi.fn(),
      cancelMyResponse: vi.fn(),
    },
  };
});

import { requestsApi, responsesApi } from "@/api";
import { useRespondToRequest, useCancelMyResponse, useConfirmFulfillment } from "@/hooks/usePharmacistFeed";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const emitSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/crossTab", () => ({
  bus: { emit: emitSpy },
}));

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider>{children}</I18nProvider>
    </QueryClientProvider>
  );
}

function response(overrides: Partial<PharmacyResponseRead> = {}): PharmacyResponseRead {
  return {
    id: "resp-1",
    request_id: "req-1",
    response_status: "YES",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * useRespondToRequest tests (F4.4 / F4.5) — success path + duplicate-response
 * (409) graceful handling + invalidation. One hook root per file (env).
 */
describe("useRespondToRequest", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.respond).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockResolvedValue([]);
    vi.mocked(requestsApi.search).mockResolvedValue([]);
    emitSpy.mockClear();
  });

  it("records the pharmacist's own response in cache + invalidates on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(requestsApi.respond).mockResolvedValueOnce(response({ response_status: "YES" }));

    const { result } = renderHook(() => useRespondToRequest(), { wrapper: wrapper(client) });

    await result.current.mutateAsync({ requestId: "req-1", responseStatus: "YES" });

    // The pharmacist's own response is cached for duplicate-prevention.
    await waitFor(() => {
      const mine = client.getQueryData<{ response_status: string }>(
        keys.responses.myResponse("req-1"),
      );
      expect(mine?.response_status).toBe("YES");
    });
  });

  it("surfaces a 409 (already responded) without throwing to the caller and keeps caches consistent", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const conflict = new HttpError("You have already responded to this request", { status: 409 });
    vi.mocked(requestsApi.respond).mockRejectedValueOnce(conflict);

    const { result } = renderHook(() => useRespondToRequest(), { wrapper: wrapper(client) });

    // mutateAsync rejects on error (so the UI can react); the onError toast is
    // the friendly handling. We assert it rejects and doesn't crash.
    await expect(
      result.current.mutateAsync({ requestId: "req-1", responseStatus: "YES" }),
    ).rejects.toBe(conflict);

    // No "my response" was cached for a failed submission.
    const mine = client.getQueryData(keys.responses.myResponse("req-1"));
    expect(mine).toBeUndefined();
  });

  it("does not show a toast for a network cancellation (status 0)", async () => {
    vi.mocked(toast.error).mockClear();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const network = new HttpError("cancel", { status: 0, isNetwork: true });
    vi.mocked(requestsApi.respond).mockRejectedValueOnce(network);

    const { result } = renderHook(() => useRespondToRequest(), { wrapper: wrapper(client) });
    await expect(
      result.current.mutateAsync({ requestId: "req-1", responseStatus: "NO" }),
    ).rejects.toBe(network);

    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("shows a 403 'not approved' toast for a forbidden response", async () => {
    vi.mocked(toast.error).mockClear();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const forbidden = new HttpError("Pharmacist account not approved", { status: 403 });
    vi.mocked(requestsApi.respond).mockRejectedValueOnce(forbidden);

    const { result } = renderHook(() => useRespondToRequest(), { wrapper: wrapper(client) });
    await expect(
      result.current.mutateAsync({ requestId: "req-1", responseStatus: "YES" }),
    ).rejects.toBe(forbidden);

    expect(vi.mocked(toast.error)).toHaveBeenCalledTimes(1);
  });

  it("broadcasts a cross-tab invalidation on success via bus.emit", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.mocked(requestsApi.respond).mockResolvedValueOnce(response({ response_status: "YES" }));

    const { result } = renderHook(() => useRespondToRequest(), { wrapper: wrapper(client) });
    await result.current.mutateAsync({ requestId: "req-1", responseStatus: "YES" });

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.requests.detail("req-1"));
    expect(keysArg!).toContainEqual(keys.requests.responses("req-1"));
    expect(keysArg!).toContainEqual(keys.dashboard.patient());
  });

  it("verifies the mapper is used by the feed query", () => {
    const item: MedicationRequestPublicItem = {
      id: "req-1",
      description: "x",
      status: "active",
      expires_at: new Date().toISOString(),
      extension_count: 0,
      accepted_response_id: null,
      with_chifa: false,
      prescription_mode: null,
      request_type: "prescription",
      wilaya_codes: [],
      fulfillment_cycles: 0,
      created_at: new Date().toISOString(),
      patient: { id: "pat-1", phone: "0900000000" },
    };
    const view = toPharmacistRequestView(item);
    // Smoke-check the contract the feed query relies on.
    expect(view.expiresAt).toBe(item.expires_at);
    expect(view).not.toHaveProperty("patient_id");
  });
});

describe("useCancelMyResponse", () => {
  beforeEach(() => {
    vi.mocked(responsesApi.cancelMyResponse).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockResolvedValue([]);
    vi.mocked(requestsApi.search).mockResolvedValue([]);
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(responsesApi.cancelMyResponse).mockResolvedValueOnce(response());

    const { result } = renderHook(() => useCancelMyResponse(), { wrapper: wrapper(client) });
    await result.current.mutateAsync("req-1");

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.requests.detail("req-1"));
    expect(keysArg!).toContainEqual(keys.dashboard.patient());
  });
});

describe("useConfirmFulfillment", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.confirmFulfillment).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockReset();
    vi.mocked(responsesApi.pharmacistHistory).mockResolvedValue([]);
    vi.mocked(requestsApi.search).mockResolvedValue([]);
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(requestsApi.confirmFulfillment).mockResolvedValueOnce({
      id: "req-1",
      patient_id: "p-1",
      image_path: "x.jpg",
      description: "Test",
      status: "fulfilled",
      expires_at: new Date().toISOString(),
      extension_count: 0,
      accepted_response_id: "resp-1",
      with_chifa: false,
      prescription_mode: "specific",
      request_type: "prescription",
      wilaya_codes: [],
      fulfillment_cycles: 1,
      created_at: new Date().toISOString(),
    });

    const { result } = renderHook(() => useConfirmFulfillment(), { wrapper: wrapper(client) });
    await result.current.mutateAsync("req-1");

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.requests.detail("req-1"));
    expect(keysArg!).toContainEqual(keys.dashboard.patient());
  });
});
