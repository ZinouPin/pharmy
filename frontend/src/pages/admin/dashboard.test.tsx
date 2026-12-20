import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminDashboardPage } from "@/pages/admin/dashboard";
import { I18nProvider } from "@/i18n";
import { HttpError } from "@/api/client";
import type { AdminDashboardStats } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      dashboard: vi.fn(),
    },
  };
});

import { adminApi } from "@/api";

function renderPage(client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter>
          <AdminDashboardPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function stats(overrides: Partial<AdminDashboardStats> = {}): AdminDashboardStats {
  return {
    total_users: 100,
    total_patients: 80,
    total_pharmacists: 15,
    pending_pharmacists: 5,
    active_requests: 30,
    fulfilled_requests: 200,
    ...overrides,
  };
}

/**
 * Admin dashboard page tests (F5.14).
 */
describe("AdminDashboardPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.dashboard).mockReset();
  });

  it("renders skeleton loading state initially", () => {
    vi.mocked(adminApi.dashboard).mockImplementation(() => new Promise(() => {}));
    renderPage();
    // Page header always renders; skeletons are aria-hidden but present.
    expect(screen.getByText(/platform dashboard/i)).toBeInTheDocument();
  });

  it("renders all stat cards on success", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats());
    renderPage();
    expect(await screen.findByText("100")).toBeInTheDocument();
    expect(screen.getByText("80")).toBeInTheDocument();
    expect(screen.getByText("15")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("200")).toBeInTheDocument();
  });

  it("renders the onboarding card when there are pending pharmacists", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats({ pending_pharmacists: 3 }));
    renderPage();
    expect(await screen.findByText(/welcome, admin/i)).toBeInTheDocument();
  });

  it("does not render the onboarding card when no pending pharmacists", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats({ pending_pharmacists: 0 }));
    renderPage();
    expect(await screen.findByText("100")).toBeInTheDocument();
    expect(screen.queryByText(/welcome, admin/i)).not.toBeInTheDocument();
  });

  it("renders error state with retry on failure", async () => {
    vi.mocked(adminApi.dashboard).mockRejectedValue(
      new HttpError("Server error", { status: 500, requestId: "req-123" }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/try again/i)).toBeInTheDocument();
    expect(screen.getByText(/req-123/i)).toBeInTheDocument();
  });

  it("re-fetches when retry is clicked", async () => {
    vi.mocked(adminApi.dashboard).mockRejectedValueOnce(
      new HttpError("Server error", { status: 500 }),
    );
    vi.mocked(adminApi.dashboard).mockResolvedValueOnce(stats());
    renderPage();
    const retry = await screen.findByRole("button", { name: /try again/i });
    fireEvent.click(retry);
    expect(await screen.findByText("100")).toBeInTheDocument();
  });

  it("renders quick action links", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats());
    renderPage();
    expect(await screen.findByText("Approvals")).toBeInTheDocument();
    expect(screen.getByText("Users")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
  });

  it("renders refresh button in header", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats());
    renderPage();
    expect(await screen.findByRole("button", { name: /refresh dashboard/i })).toBeInTheDocument();
  });

  it("shows 'Review' CTA link when there are pending approvals", async () => {
    vi.mocked(adminApi.dashboard).mockResolvedValue(stats({ pending_pharmacists: 5 }));
    renderPage();
    expect(await screen.findByText("Review")).toBeInTheDocument();
  });
});
