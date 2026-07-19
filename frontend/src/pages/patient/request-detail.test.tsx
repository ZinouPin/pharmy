import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PatientRequestDetailPage } from "@/pages/patient/request-detail";
import { I18nProvider } from "@/i18n";
import type { MedicationRequestRead } from "@/types/domain";

// Mock the heavy hooks so the test focuses on button visibility + flow.
const mUseRequestDetail = vi.fn();
const mUseRequestResponses = vi.fn();
const mUseCountdownExpiry = vi.fn();
const mUseAcceptResponse = vi.fn();
const mUseCancelAcceptance = vi.fn();
const mUseConfirmFulfillmentByPatient = vi.fn();
const mUseUndoFulfillment = vi.fn();
const mUseDeleteRequest = vi.fn();
const mUseExtendRequest = vi.fn();

vi.mock("@/hooks/usePatientRequests", () => ({
  useRequestDetail: () => mUseRequestDetail(),
  useRequestResponses: () => mUseRequestResponses(),
  useAcceptResponse: () => mUseAcceptResponse(),
  useCancelAcceptance: () => mUseCancelAcceptance(),
  useConfirmFulfillmentByPatient: () => mUseConfirmFulfillmentByPatient(),
  useUndoFulfillment: () => mUseUndoFulfillment(),
  useDeleteRequest: () => mUseDeleteRequest(),
  useExtendRequest: () => mUseExtendRequest(),
}));

vi.mock("@/hooks/useCountdownExpiry", () => ({
  useCountdownExpiry: () => mUseCountdownExpiry(),
}));

vi.mock("@/hooks/useProfile", () => ({
  usePatientProfile: () => ({ data: null }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "patient" }),
}));

vi.mock("@/components/patient/prescription-image", () => ({
  PrescriptionImage: () => <div data-testid="prescription-image-stub" />,
}));

vi.mock("@/components/patient/request-responses", () => ({
  RequestResponses: () => <div data-testid="request-responses-stub" />,
}));

vi.mock("@/components/patient/request-timeline", () => ({
  RequestTimeline: () => <div data-testid="request-timeline-stub" />,
}));

function makeRequest(overrides: Partial<MedicationRequestRead> = {}): MedicationRequestRead {
  return {
    id: "req-1",
    patient_id: "pat-1",
    image_path: "x.jpg",
    description: null,
    status: "pending_fulfillment",
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extension_count: 0,
    accepted_response_id: "resp-1",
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

function setupIdleHook() {
  mUseRequestDetail.mockReturnValue({ data: null, isLoading: false });
  mUseRequestResponses.mockReturnValue({ data: { responses: [] }, isLoading: false });
  mUseCountdownExpiry.mockReturnValue(undefined);
  mUseAcceptResponse.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  mUseCancelAcceptance.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  mUseConfirmFulfillmentByPatient.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  mUseUndoFulfillment.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  mUseDeleteRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  mUseExtendRequest.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <MemoryRouter initialEntries={["/patient/request/req-1"]}>
          <Routes>
            <Route
              path="/patient/request/:id"
              element={<PatientRequestDetailPage />}
            />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("PatientRequestDetailPage — confirm/undo fulfilment buttons", () => {
  beforeEach(() => {
    setupIdleHook();
  });

  it("shows the 'I received my medication' button on pending_fulfillment", () => {
    mUseRequestDetail.mockReturnValue({
      data: makeRequest({ status: "pending_fulfillment" }),
      isLoading: false,
    });
    renderPage();
    expect(
      screen.getByTestId("patient-confirm-fulfillment"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("patient-undo-fulfillment")).not.toBeInTheDocument();
  });

  it("shows the 'Undo fulfilment' button on fulfilled", () => {
    mUseRequestDetail.mockReturnValue({
      data: makeRequest({
        status: "fulfilled",
        fulfilled_at: new Date().toISOString(),
        fulfilled_by_response_id: "resp-1",
        fulfillment_cycles: 1,
      }),
      isLoading: false,
    });
    renderPage();
    expect(
      screen.getByTestId("patient-undo-fulfillment"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("patient-confirm-fulfillment"),
    ).not.toBeInTheDocument();
  });

  it("does not show the new buttons on active", () => {
    mUseRequestDetail.mockReturnValue({
      data: makeRequest({ status: "active", accepted_response_id: null }),
      isLoading: false,
    });
    renderPage();
    expect(
      screen.queryByTestId("patient-confirm-fulfillment"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("patient-undo-fulfillment"),
    ).not.toBeInTheDocument();
  });

  it("does not show the new buttons on cancelled", () => {
    mUseRequestDetail.mockReturnValue({
      data: makeRequest({ status: "cancelled", accepted_response_id: null }),
      isLoading: false,
    });
    renderPage();
    expect(
      screen.queryByTestId("patient-confirm-fulfillment"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("patient-undo-fulfillment"),
    ).not.toBeInTheDocument();
  });

  it("clicking 'I received my medication' opens a confirm dialog", async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mUseConfirmFulfillmentByPatient.mockReturnValue({
      mutateAsync,
      isPending: false,
    });
    mUseRequestDetail.mockReturnValue({
      data: makeRequest({ status: "pending_fulfillment" }),
      isLoading: false,
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId("patient-confirm-fulfillment"));
    // The confirm dialog title and body are i18n strings; assert one of
    // them is present.
    expect(
      await screen.findByText(/mark this request as fulfilled/i),
    ).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
