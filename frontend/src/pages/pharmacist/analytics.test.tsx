import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { PharmacistAnalyticsView } from "@/components/pharmacist/pharmacist-analytics";
import { I18nProvider } from "@/i18n";
import type { PharmacistAnalytics } from "@/types/domain";

// The analytics view reads notifications + auth; stub both to isolate KPI logic.
vi.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({ data: [], isLoading: false }),
  useMarkRead: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "pharmacist" }),
}));

function renderView(analytics: PharmacistAnalytics) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <PharmacistAnalyticsView analytics={analytics} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/**
 * Pharmacist analytics view tests (F4.7) — KPI card rendering + derived
 * acceptance rate. The empty-state path is covered too.
 */
describe("PharmacistAnalyticsView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the KPI values derived from the analytics payload", () => {
    renderView({
      total_responses: 10,
      yes_responses: 4,
      no_responses: 6,
      fulfilled_requests: 2,
    });
    // Total / accepted(YES) / declined(NO) raw counts.
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    // 2 fulfilled of 4 yes → 50%.
    expect(screen.getByText("50%")).toBeInTheDocument();
  });

  it("shows the empty state when the pharmacist has no responses", () => {
    renderView({
      total_responses: 0,
      yes_responses: 0,
      no_responses: 0,
      fulfilled_requests: 0,
    });
    expect(screen.getByText(/no responses yet/i)).toBeInTheDocument();
    // 0% and the zero counts still render.
    expect(screen.getByText("0%")).toBeInTheDocument();
  });

  it("renders all four KPI labels", () => {
    renderView({
      total_responses: 1,
      yes_responses: 1,
      no_responses: 0,
      fulfilled_requests: 1,
    });
    expect(screen.getByText(/total responses/i)).toBeInTheDocument();
    expect(screen.getByText(/accepted offers/i)).toBeInTheDocument();
    expect(screen.getByText(/^declined$/i)).toBeInTheDocument();
    expect(screen.getByText(/acceptance rate/i)).toBeInTheDocument();
  });
});
