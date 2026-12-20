import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PharmacistResponsesPage } from "@/pages/pharmacist/responses";
import { I18nProvider } from "@/i18n";
import type { PharmacistHistoryItem } from "@/lib/pharmacist";

// Control the history data per test.
let historyState: {
  data: PharmacistHistoryItem[] | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => void;
};

vi.mock("@/hooks/usePharmacistFeed", () => ({
  usePharmacistHistory: () => historyState,
}));

function item(overrides: Partial<PharmacistHistoryItem> = {}): PharmacistHistoryItem {
  return {
    id: "req-1",
    description: "Amoxicillin",
    status: "fulfilled",
    expiresAt: new Date(Date.now() - 1000).toISOString(),
    extensionCount: 0,
    acceptedResponseId: "resp-1",
    withChifa: false,
    createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    patientPhone: null,
    prescriptionMode: null,
    responseStatus: "YES",
    responseCreatedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <PharmacistResponsesPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/**
 * Pharmacist responses history tests (F4.6) — tab filtering + sort + the
 * privacy guarantee (no patient identity).
 */
describe("PharmacistResponsesPage", () => {
  beforeEach(() => {
    historyState = {
      data: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
  });

  it("shows an empty state when the pharmacist has no responses", () => {
    renderPage();
    expect(screen.getByText(/no responses yet/i)).toBeInTheDocument();
  });

  it("renders KPI tiles with live counts per tab", () => {
    historyState.data = [
      item({ id: "r1", responseStatus: "YES" }),
      item({ id: "r2", responseStatus: "NO" }),
      item({ id: "r3", responseStatus: null }),
    ];
    renderPage();
    // Tabs double as KPI tiles: label + big count each.
    expect(screen.getByRole("tab", { name: /^all/i })).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: /^available/i })).toHaveTextContent("1");
    expect(screen.getByRole("tab", { name: /^not available/i })).toHaveTextContent("1");
  });

  it("shows card skeletons while loading", () => {
    historyState.isLoading = true;
    renderPage();
    expect(screen.getByTestId("history-skeleton")).toBeInTheDocument();
    expect(screen.queryByText(/no responses yet/i)).toBeNull();
  });

  it("renders rows grouped and filterable by tab", () => {
    historyState.data = [
      item({ id: "r1", description: "Amox", responseStatus: "YES" }),
      item({ id: "r2", description: "Insulin", responseStatus: "NO" }),
      item({ id: "r3", description: "Cough syrup", responseStatus: null }),
    ];
    renderPage();

    // All tab: all three descriptions visible.
    expect(screen.getByText("Amox")).toBeInTheDocument();
    expect(screen.getByText("Insulin")).toBeInTheDocument();
    expect(screen.getByText("Cough syrup")).toBeInTheDocument();

    // Tab counts reflect the data.
    expect(screen.getByText("3")).toBeInTheDocument(); // All count

    // Switch to the Available (YES) tab. The accessible name includes the
    // count badge, so match the leading label.
    fireEvent.click(screen.getByRole("tab", { name: /^Available/i }));
    expect(screen.getByText("Amox")).toBeInTheDocument();
    expect(screen.queryByText("Insulin")).toBeNull();

    // Switch to the Not available (NO) tab.
    fireEvent.click(screen.getByRole("tab", { name: /^Not available/i }));
    expect(screen.getByText("Insulin")).toBeInTheDocument();
    expect(screen.queryByText("Amox")).toBeNull();
  });

  it("sorts by created_at newest vs oldest", () => {
    const older = item({ id: "r1", description: "Older", createdAt: "2026-01-01T00:00:00.000Z" });
    const newer = item({ id: "r2", description: "Newer", createdAt: "2026-06-01T00:00:00.000Z" });
    historyState.data = [older, newer];
    renderPage();

    // Newest (default): Newer first.
    const cards = screen.getAllByRole("link");
    expect(cards[0]).toHaveAttribute("href", "/pharmacist/request/r2");

    // Oldest: Older first.
    fireEvent.change(screen.getByRole("combobox", { name: /sort/i }), {
      target: { value: "oldest" },
    });
    const cardsAfter = screen.getAllByRole("link");
    expect(cardsAfter[0]).toHaveAttribute("href", "/pharmacist/request/r1");
  });

  it("never renders patient identity", () => {
    historyState.data = [item({ id: "r1", description: "Amox" })];
    const { container } = renderPage();
    expect(container.textContent).not.toContain("patient");
    expect(container.textContent).not.toContain("image_path");
  });

  it("searches by description or id", () => {
    historyState.data = [
      item({ id: "r1", description: "Amoxicillin" }),
      item({ id: "r2", description: "Insulin" }),
    ];
    renderPage();
    fireEvent.change(screen.getByLabelText(/search/i), { target: { value: "insulin" } });
    expect(screen.getByText("Insulin")).toBeInTheDocument();
    expect(screen.queryByText("Amoxicillin")).toBeNull();
  });

  it("search input renders an icon that is a flex sibling, not an absolute overlay (no icon-overlap regression)", () => {
    historyState.data = [item({ id: "r1", description: "Amox" })];
    renderPage();
    const search = screen.getByLabelText(/search/i) as HTMLInputElement;
    // The <Input> primitive wraps the field in a flex container; the icon
    // lives in a sibling <span aria-hidden="true"> to the left of the
    // <input>, not as an absolute overlay on top of the <input>.
    const wrapper = search.parentElement;
    expect(wrapper).toBeInTheDocument();
    expect(wrapper?.className).toMatch(/flex.*items-center/);
    const iconContainer = wrapper?.querySelector("[aria-hidden='true']");
    expect(iconContainer).toBeTruthy();
    // The icon is a sibling of the <input>, NOT an ancestor/overlay.
    expect(iconContainer?.contains(search)).toBe(false);
  });
});
