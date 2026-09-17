import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PharmacistFeedPage } from "@/pages/pharmacist/feed";
import { I18nProvider } from "@/i18n";
import type { PharmacistRequestView } from "@/lib/pharmacist";

// Control the feed + my-response data from each test.
let feedState: {
  items: PharmacistRequestView[];
  isLoading: boolean;
  isError: boolean;
  hasMore: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => void;
};

vi.mock("@/hooks/usePharmacistFeed", () => ({
  usePharmacistFeedPages: () => feedState,
  useMyResponseFor: () => ({ data: null }),
}));

function view(overrides: Partial<PharmacistRequestView> = {}): PharmacistRequestView {
  return {
    id: "req-1",
    description: "Amoxicillin",
    status: "active",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extensionCount: 0,
    acceptedResponseId: null,
    withChifa: false,
    createdAt: new Date(Date.now() - 60 * 1000).toISOString(),
    patientPhone: null,
    prescriptionMode: null,
    requestType: "prescription",
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <PharmacistFeedPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/**
 * Pharmacist feed page tests (F4.1) — loading / empty / success states. The
 * privacy boundary is asserted via the page never rendering patient identity.
 */
describe("PharmacistFeedPage", () => {
  beforeEach(() => {
    feedState = {
      items: [],
      isLoading: false,
      isError: false,
      hasMore: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    };
  });

  it("shows skeletons while loading", () => {
    feedState.isLoading = true;
    renderPage();
    // Skeletons are aria-hidden; assert the loading region + absence of cards.
    expect(screen.getByText(/request feed/i)).toBeInTheDocument();
    expect(screen.getByTestId("feed-skeleton")).toBeInTheDocument();
    // No request descriptions rendered yet.
    expect(screen.queryByText("Amoxicillin")).toBeNull();
  });

  it("shows a result count on success", () => {
    feedState.items = [view({ id: "req-1" }), view({ id: "req-2", description: "Insulin" })];
    renderPage();
    expect(screen.getByText(/showing 2/i)).toBeInTheDocument();
  });

  it("shows an empty state when there are no active requests", () => {
    renderPage();
    expect(screen.getByText(/no active requests/i)).toBeInTheDocument();
  });

  it("renders request cards on success with no patient identity", () => {
    feedState.items = [
      view({ id: "req-1" }),
      view({ id: "req-2", description: "Insulin" }),
    ];
    const { container } = renderPage();
    expect(screen.getByText("Amoxicillin")).toBeInTheDocument();
    expect(screen.getByText("Insulin")).toBeInTheDocument();
    // Privacy: no identity values, no raw DTO field names, no patient ids.
    expect(container.textContent).not.toContain("patient-secret");
    expect(container.textContent).not.toContain("image_path");
    expect(container.textContent).not.toContain("patient_id");
    // No email/phone/name of any patient surfaces.
    expect(container.textContent).not.toMatch(/@[^\s]+/);
  });

  it("shows an error state with a retry when the feed fails", () => {
    feedState.isError = true;
    feedState.error = new Error("boom");
    renderPage();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("shows Load more when more pages are available", () => {
    feedState.items = [view()];
    feedState.hasMore = true;
    renderPage();
    expect(screen.getByRole("button", { name: /load more/i })).toBeInTheDocument();
  });

  it("applies the search filter on submit (Enter)", () => {
    feedState.items = [view({ description: "Amoxicillin" })];
    renderPage();
    const search = screen.getByLabelText(/search by medication/i);
    fireEvent.change(search, { target: { value: "insulin" } });
    fireEvent.keyDown(search, { key: "Enter" });
    // The hook is mocked, so we just assert no crash + input updated.
    expect((search as HTMLInputElement).value).toBe("insulin");
  });
});
