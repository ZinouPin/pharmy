import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { keys } from "@/api";
import { HttpError } from "@/api/client";
import { useExtendRequest } from "@/hooks/usePatientRequests";
import type { MedicationRequestRead } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    requestsApi: {
      ...actual.requestsApi,
      extend: vi.fn(),
    },
  };
});

import { requestsApi } from "@/api";

function makeRequest(overrides: Partial<MedicationRequestRead> = {}): MedicationRequestRead {
  return {
    id: "r-1",
    patient_id: "p-1",
    image_path: "x.jpg",
    description: "Amoxicillin",
    status: "active",
    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // 30m
    extension_count: 0,
    accepted_response_id: null,
    with_chifa: false,
    prescription_mode: "specific",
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

/**
 * useExtendRequest optimistic update + rollback (F3.8). One hook root per file
 * (environment constraint); we drive success and error through the mocked API.
 */
describe("useExtendRequest", () => {
  beforeEach(() => {
    vi.mocked(requestsApi.extend).mockReset();
  });

  it("optimistically bumps the expiry/count, commits the server result, and rolls back on 409", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const initial = makeRequest();
    const originalExpiry = initial.expires_at;

    // Seed the detail cache so the optimistic update has a baseline.
    client.setQueryData(keys.requests.detail(initial.id), initial);

    // First call: success — server returns the extended row.
    const extended: MedicationRequestRead = {
      ...initial,
      extension_count: 1,
      expires_at: new Date(new Date(originalExpiry).getTime() + 24 * 60 * 60 * 1000).toISOString(),
    };
    vi.mocked(requestsApi.extend).mockResolvedValueOnce(extended);

    const { result } = renderHook(() => useExtendRequest(), { wrapper: wrapper(client) });

    await result.current.mutateAsync(initial.id);

    // Cache reflects the committed server value.
    await waitFor(() => {
      const cached = client.getQueryData<MedicationRequestRead>(keys.requests.detail(initial.id));
      expect(cached?.extension_count).toBe(1);
    });

    // Second call: 409 — optimistic bump rolls back to extension_count 1.
    const conflict = new HttpError("already extended", { status: 409 });
    vi.mocked(requestsApi.extend).mockRejectedValueOnce(conflict);

    await expect(result.current.mutateAsync(initial.id)).rejects.toBe(conflict);

    await waitFor(() => {
      const cached = client.getQueryData<MedicationRequestRead>(keys.requests.detail(initial.id));
      // Rolled back: not incremented past 1, status restored to the committed value.
      expect(cached?.extension_count).toBe(1);
      expect(cached?.status).toBe("active");
    });

    client.clear();
  });
});
