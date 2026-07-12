import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminPharmacistDetailPage } from "@/pages/admin/pharmacist-detail";
import { I18nProvider } from "@/i18n";
import { HttpError } from "@/api/client";
import type { AdminUserDetail } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      userDetail: vi.fn(),
      pharmacistDocumentUrl: (id: string) => `/admin/pharmacists/${id}/document`,
    },
  };
});

vi.mock("@/hooks/useObjectUrl", () => ({
  useObjectUrl: vi.fn(() => ({
    url: null,
    loading: false,
    error: null,
    retry: vi.fn(),
  })),
}));

import { adminApi } from "@/api";
import { useObjectUrl } from "@/hooks/useObjectUrl";

function renderPage(pharmacistId = "u-1", client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter initialEntries={[`/admin/pharmacists/${pharmacistId}`]}>
          <Routes>
            <Route path="/admin/pharmacists/:id" element={<AdminPharmacistDetailPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function detail(overrides: Partial<AdminUserDetail> = {}): AdminUserDetail {
  return {
    id: "u-1",
    name: "Alice",
    phone: "0900000001",
    role: "pharmacist",
    status: "pending",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Pharmacist detail page tests (F5.14).
 */
describe("AdminPharmacistDetailPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.userDetail).mockReset();
    vi.mocked(useObjectUrl).mockReturnValue({
      url: null,
      loading: false,
      error: null,
      retry: vi.fn(),
    });
  });

  it("renders loading skeleton initially", () => {
    vi.mocked(adminApi.userDetail).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: /pharmacist application/i })).toBeInTheDocument();
  });

  it("renders profile on success", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    expect(await screen.findByText("0900000001")).toBeInTheDocument();
    expect(screen.getByText("Pharmacist")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("renders error state on failure", async () => {
    vi.mocked(adminApi.userDetail).mockRejectedValue(
      new HttpError("Not found", { status: 404 }),
    );
    renderPage();
    expect(await screen.findByText(/we couldn.t find this pharmacist/i)).toBeInTheDocument();
  });

  it("renders document section", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    expect(await screen.findByText(/license \/ proof document/i)).toBeInTheDocument();
  });

  it("renders back link to approvals", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    const backLink = await screen.findByRole("link", { name: /back to approvals/i });
    expect(backLink).toHaveAttribute("href", "/admin/approvals");
  });

  it("renders document image when URL is available", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    vi.mocked(useObjectUrl).mockReturnValue({
      url: "blob:fake/1/100",
      loading: false,
      error: null,
      retry: vi.fn(),
    });
    renderPage();
    const img = await screen.findByAltText(/license \/ proof document/i);
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "blob:fake/1/100");
  });

  it("renders document loading skeleton while fetching", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    vi.mocked(useObjectUrl).mockReturnValue({
      url: null,
      loading: true,
      error: null,
      retry: vi.fn(),
    });
    renderPage();
    expect(await screen.findByText(/license \/ proof document/i)).toBeInTheDocument();
  });

  it("renders document error state when fetch fails", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    vi.mocked(useObjectUrl).mockReturnValue({
      url: null,
      loading: false,
      error: { kind: "unknown", message: "Failed to load" },
      retry: vi.fn(),
    });
    renderPage();
    expect(await screen.findByText(/could not load document/i)).toBeInTheDocument();
  });

  it("never displays patient identity information", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    const { container } = renderPage();
    await screen.findByText("0900000001");
    // No patient_id / image_path / prescription fields should leak.
    expect(container.textContent).not.toContain("patient_id");
    expect(container.textContent).not.toContain("image_path");
    expect(container.textContent).not.toContain("prescription");
  });
});
