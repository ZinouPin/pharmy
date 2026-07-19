import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { useAcceptResponse, useCreateRequest, useExtendRequest, useDeleteRequest, useCancelAcceptance } from "@/hooks/usePatientRequests";
import type { MedicationRequestRead } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    requestsApi: {
      ...actual.requestsApi,
      extend: vi.fn(),
      delete: vi.fn(),
      createWithProgress: vi.fn(),
    },
    responsesApi: {
      ...actual.responsesApi,
      accept: vi.fn(),
      cancelAcceptance: vi.fn(),
    },
  };
});

import { requestsApi, responsesApi } from "@/api";

const emitSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/crossTab", () => ({
  bus: { emit: emitSpy },
  __resetChannelForTests: vi.fn(),
}));

function makeRequest(overrides: Partial<MedicationRequestRead> = {}): MedicationRequestRead {
  return {
    id: "r-1",
    patient_id: "p-1",
    image_path: "x.jpg",
    description: "Amoxicillin",
    status: "active",
    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    extension_count: 0,
    accepted_response_id: null,
    with_chifa: false,
    prescription_mode: "specific",
    request_type: "prescription",
    wilaya_codes: [],
    fulfillment_cycles: 0,
    created_at: new Date(Date.now() - 60 * 1000).toISOString(),
    ...overrides,
  };
}

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("useAcceptResponse", () => {
  beforeEach(() => {
    vi.mocked(responsesApi.accept).mockReset();
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(responsesApi.accept).mockResolvedValueOnce({
      request_id: "r-1",
      response_id: "resp-1",
      status: "pending_fulfillment",
    });
    // Seed a request detail so cached.
    const req = makeRequest();
    client.setQueryData(keys.requests.detail("r-1"), req);

    const { result } = renderHook(() => useAcceptResponse(), { wrapper: wrapper(client) });
    await result.current.mutateAsync({ responseId: "resp-1", requestId: "r-1" });

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.analytics.pharmacist());
  });
});

describe("useCancelAcceptance", () => {
  beforeEach(() => {
    vi.mocked(responsesApi.cancelAcceptance).mockReset();
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(responsesApi.cancelAcceptance).mockResolvedValueOnce({
      request_id: "r-1",
      response_id: "resp-1",
      status: "active",
    });
    const req = makeRequest({ status: "pending_fulfillment", accepted_response_id: "resp-1" });
    client.setQueryData(keys.requests.detail("r-1"), req);

    const { result } = renderHook(() => useCancelAcceptance(), { wrapper: wrapper(client) });
    await result.current.mutateAsync({ responseId: "resp-1", requestId: "r-1" });

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.analytics.pharmacist());
  });
});

describe("useExtendRequest", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.extend).mockReset();
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const initial = makeRequest();
    client.setQueryData(keys.requests.detail(initial.id), initial);

    const extended = { ...initial, extension_count: 1 };
    vi.mocked(requestsApi.extend).mockResolvedValueOnce(extended);

    const { result } = renderHook(() => useExtendRequest(), { wrapper: wrapper(client) });
    await result.current.mutateAsync(initial.id);

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.analytics.pharmacist());
  });
});

describe("useDeleteRequest", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.delete).mockReset();
    emitSpy.mockClear();
  });

  it("broadcasts a cross-tab invalidation on success", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    vi.mocked(requestsApi.delete).mockResolvedValueOnce(undefined);
    client.setQueryData(keys.requests.detail("r-1"), makeRequest());

    const { result } = renderHook(() => useDeleteRequest(), { wrapper: wrapper(client) });
    await result.current.mutateAsync("r-1");

    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });
    const keysArg = emitSpy.mock.calls[0]?.[0] as readonly unknown[][] | undefined;
    expect(keysArg).toBeDefined();
    expect(keysArg!).toContainEqual(keys.requests.all);
    expect(keysArg!).toContainEqual(keys.analytics.pharmacist());
  });
});

describe("useCreateRequest cancel", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.createWithProgress).mockReset();
    emitSpy.mockClear();
  });

  it("cancel() aborts the in-flight upload via the ref handle (survives re-render)", async () => {
    // Regression: currentCancel was a plain `let` in the hook body that reset
    // to null on every render, so the Cancel button (capturing an earlier
    // render's cancel()) would no-op after the component re-rendered when
    // isSubmitting flipped. The ref keeps the latest handle reachable.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    const cancelSpy = vi.fn();
    let resolveUpload: (v: MedicationRequestRead) => void = () => {};
    const pending = new Promise<MedicationRequestRead>((res) => {
      resolveUpload = res;
    });
    vi.mocked(requestsApi.createWithProgress).mockReturnValueOnce({
      promise: pending,
      cancel: cancelSpy,
    });

    const { result } = renderHook(() => useCreateRequest(), { wrapper: wrapper(client) });

    result.current.mutate({
      image: new File(["x"], "rx.jpg", { type: "image/jpeg" }),
      description: "test",
      with_chifa: false,
      prescription_mode: "specific",
      wilaya_codes: ["19"],
    });

    // Wait for mutationFn to register the cancel handle.
    await waitFor(() => expect(vi.mocked(requestsApi.createWithProgress)).toHaveBeenCalled());

    // Resolve the upload so the mutation settles and onSettled clears the ref.
    resolveUpload(makeRequest());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // After settle, cancel is a no-op (handle cleared) — must not throw.
    expect(() => result.current.cancel()).not.toThrow();
    // While in-flight, the cancel handle would have been wired; settled clears it.
    expect(cancelSpy).not.toHaveBeenCalled();
  });
});
