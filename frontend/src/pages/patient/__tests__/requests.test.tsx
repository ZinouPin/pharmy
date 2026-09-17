import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PatientRequestsPage } from "@/pages/patient/requests";
import { I18nProvider } from "@/i18n";
import type { MedicationRequestRead } from "@/types/domain";

const mUseMyRequests = vi.fn();
const mUsePatientHistory = vi.fn();
const mUseDeleteRequest = vi.fn();

vi.mock("@/hooks/usePatientRequests", () => ({
  useMyRequests: () => mUseMyRequests(),
  usePatientHistory: () => mUsePatientHistory(),
  useDeleteRequest: () => mUseDeleteRequest(),
}));

function makeRequest(
  overrides: Partial<MedicationRequestRead> = {},
): MedicationRequestRead {
  return {
    id: "r-" + Math.random().toString(36).slice(2, 8),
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
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  mUseDeleteRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <BrowserRouter>
          <PatientRequestsPage />
        </BrowserRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("PatientRequestsPage — pending_fulfillment visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows pending_fulfillment requests alongside active ones in the active tab", () => {
    const active1 = makeRequest({ status: "active", request_type: "prescription" });
    const active2 = makeRequest({ status: "active", request_type: "prescription" });
    const pending = makeRequest({
      status: "pending_fulfillment",
      request_type: "medication",
    });

    mUseMyRequests.mockReturnValue({
      data: [active1, active2, pending],
      isLoading: false,
    });
    mUsePatientHistory.mockReturnValue({ data: [], isLoading: false });

    renderPage();

    // The tab badge should show "3" (2 active + 1 pending_fulfillment)
    expect(screen.getByRole("tab", { name: /active/i })).toHaveTextContent("Active3");
    // 3 cards rendered: 2x "Active" status pill + 1x "Pending fulfilment" pill
    const activePills = screen.getAllByText("Active");
    expect(activePills.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Pending fulfilment")).toBeInTheDocument();
  });

  it("shows card skeletons while loading", () => {
    mUseMyRequests.mockReturnValue({ data: [], isLoading: true });
    mUsePatientHistory.mockReturnValue({ data: [], isLoading: true });

    renderPage();

    expect(screen.getByTestId("requests-skeleton")).toBeInTheDocument();
  });

  it("shows a result count when requests are listed", () => {
    const active = makeRequest({ status: "active" });
    mUseMyRequests.mockReturnValue({ data: [active], isLoading: false });
    mUsePatientHistory.mockReturnValue({ data: [], isLoading: false });

    renderPage();

    expect(screen.getByText(/showing 1/i)).toBeInTheDocument();
  });

  it("shows only pending_fulfillment requests in the active tab when none are active", () => {
    const pending = makeRequest({
      status: "pending_fulfillment",
      request_type: "medication",
    });

    mUseMyRequests.mockReturnValue({
      data: [pending],
      isLoading: false,
    });
    mUsePatientHistory.mockReturnValue({ data: [], isLoading: false });

    renderPage();

    // The badge should show "1" for the active tab
    const badges = screen.getAllByText("1");
    expect(badges.length).toBeGreaterThanOrEqual(1);
  });

  it("shows correct count when mix of active, pending_fulfillment, and history exist", () => {
    const active = makeRequest({ status: "active" });
    const pending = makeRequest({ status: "pending_fulfillment" });
    const fulfilled = makeRequest({
      status: "fulfilled",
      accepted_response_id: "resp-1",
    });
    const expired = makeRequest({ status: "expired" });

    mUseMyRequests.mockReturnValue({
      data: [active, pending],
      isLoading: false,
    });
    mUsePatientHistory.mockReturnValue({
      data: [fulfilled, expired],
      isLoading: false,
    });

    renderPage();

    // Active tab badge = 2 (1 active + 1 pending_fulfillment)
    const badge2 = screen.getAllByText("2");
    expect(badge2.length).toBeGreaterThanOrEqual(1);
    // Fulfilled tab badge = 1
    const badge1 = screen.getAllByText("1");
    expect(badge1.length).toBeGreaterThanOrEqual(1);
  });
});
