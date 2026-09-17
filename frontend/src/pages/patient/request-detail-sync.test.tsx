import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PatientRequestDetailPage } from "@/pages/patient/request-detail";
import { I18nProvider } from "@/i18n";
import { tokenStore } from "@/auth/tokenStore";
import { NotificationStreamBridge } from "@/app/App";
import type { MedicationRequestRead } from "@/types/domain";

const REQ = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

const { mockMyRequestResponses, mockRequestDetail, openSseStreamSpy } = vi.hoisted(
  () => ({
    mockMyRequestResponses: vi.fn(),
    mockRequestDetail: vi.fn(),
    openSseStreamSpy: vi.fn(),
  }),
);

vi.mock("@/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/api")>();
  return {
    ...mod,
    responsesApi: {
      ...mod.responsesApi,
      myRequestResponses: (...args: unknown[]) => mockMyRequestResponses(...args),
    },
    requestsApi: {
      ...mod.requestsApi,
      detail: (...args: unknown[]) => mockRequestDetail(...args),
    },
  };
});

interface FakeHandle {
  events: Map<string, Set<(ev: { type: string; data: string }) => void>>;
  close: () => void;
  done: Promise<void>;
  addEventListener: (type: string, cb: (ev: { type: string; data: string }) => void) => void;
  removeEventListener: () => void;
}

function makeFakeHandle(): FakeHandle {
  const events = new Map<string, Set<(ev: { type: string; data: string }) => void>>();
  return {
    events,
    close() {},
    done: new Promise(() => undefined),
    addEventListener(type, cb) {
      let set = events.get(type);
      if (!set) {
        set = new Set();
        events.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener() {},
  };
}

let handle: FakeHandle;

vi.mock("@/lib/sseClient", () => ({
  openSseStream: (...args: unknown[]) => openSseStreamSpy(...args),
}));

// Use the real tokenStore like the working test does.
// The useNotificationStream hook calls tokenStore.get() directly.
vi.mock("@/auth", () => ({
  useAuth: () => ({
    user: { id: "pat-1", role: "patient", status: "active" },
    role: "patient",
    status: "active",
  }),
}));

vi.mock("@/hooks/useCountdownExpiry", () => ({
  useCountdownExpiry: () => undefined,
}));

vi.mock("@/components/patient/prescription-image", () => ({
  PrescriptionImage: () => <div data-testid="prescription-image-stub" />,
}));

// Keep the real RequestResponses so new rows must actually render.
vi.mock("@/components/patient/request-timeline", () => ({
  RequestTimeline: () => <div data-testid="request-timeline-stub" />,
}));

function makeRequest(): MedicationRequestRead {
  return {
    id: REQ,
    patient_id: "pat-1",
    image_path: "x.jpg",
    description: null,
    status: "active",
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extension_count: 0,
    accepted_response_id: null,
    fulfilled_at: null,
    fulfilled_by_response_id: null,
    with_chifa: false,
    prescription_mode: "full",
    request_type: "prescription",
    wilaya_codes: ["19"],
    fulfillment_cycles: 0,
    created_at: new Date(Date.now() - 60_000).toISOString(),
    response_count: 0,
  };
}

const YES_RESPONSE = {
  id: "resp-1",
  response_status: "YES",
  pharmacy_name: "Pharmacie X",
  pharmacy_address: "12 Rue Didouche, Alger",
  navigation_perk_granted: false,
  created_at: new Date().toISOString(),
};

function renderPage(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter initialEntries={[`/patient/request/${REQ}`]}>
          <Routes>
            <Route path="/patient/request/:id" element={<PatientRequestDetailPage />} />
          </Routes>
          {/* NotificationStreamBridge sets up the SSE connection for real-time updates */}
          <NotificationStreamBridge />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/**
 * TEST 1 — full-path realtime sync: the open detail page shows the
 * pharmacist's response after the SSE frame, with no reload. The real
 * useNotificationStream + real request hooks run; only the transport
 * (SSE) and HTTP layer are stubbed. The stubbed API returns an empty
 * list first (pre-response server state) and the new row afterwards,
 * mirroring a post-commit backend.
 */
describe("PatientRequestDetailPage realtime sync (TEST 1)", () => {
  beforeEach(() => {
    handle = makeFakeHandle();
    openSseStreamSpy.mockReset();
    openSseStreamSpy.mockReturnValue(handle);
    tokenStore.set("test-token-abc");
    mockRequestDetail.mockReset();
    mockRequestDetail.mockResolvedValue(makeRequest());
    // First fetch: no responses yet; every later fetch: the YES row.
    mockMyRequestResponses.mockReset();
    mockMyRequestResponses
      .mockResolvedValueOnce({ responses: [] })
      .mockResolvedValue({ responses: [YES_RESPONSE] });
  });

  afterEach(() => {
    tokenStore.clear();
  });

  it("renders the new pharmacy response when the SSE frame arrives, without reload", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderPage(client);
    await waitFor(() => expect(openSseStreamSpy).toHaveBeenCalled());
    await waitFor(() => expect(mockMyRequestResponses).toHaveBeenCalled());

    // Pre-response state: empty responses area.
    expect(screen.queryByTestId("response-pharmacy-block")).toBeNull();

    const frame = JSON.stringify({
      type: "notification",
      payload: {
        id: "n-1",
        type: "response_received",
        title: "Medication Available",
        message: "A pharmacy responded YES to your request.",
        is_read: false,
        created_at: new Date().toISOString(),
        data: { request_id: REQ },
      },
    });
    act(() => {
      for (const cb of Array.from(handle.events.get("notification") ?? [])) {
        cb({ type: "notification", data: frame });
      }
    });

    // Wait for the refetch to complete (invalidation + refetch cycle).
    // The refetchInterval is 15s but invalidateQueries triggers a
    // refetch immediately because the query becomes stale.
    await waitFor(
      () => {
        expect(screen.getByTestId("response-pharmacy-block")).toBeInTheDocument();
      },
      { timeout: 5000 }
    );

    // Verify the mock was called a second time (the refetch).
    expect(mockMyRequestResponses.mock.calls.length).toBeGreaterThanOrEqual(2);

    unmount();
  });
});
