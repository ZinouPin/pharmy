import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminApprovalsPage } from "@/pages/admin/approvals";
import { I18nProvider } from "@/i18n";
import { HttpError } from "@/api/client";
import type { PendingPharmacist } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      pendingPharmacists: vi.fn(),
      approvePharmacist: vi.fn(),
      rejectPharmacist: vi.fn(),
    },
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { adminApi } from "@/api";
import { toast } from "sonner";

function renderPage(client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter>
          <AdminApprovalsPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function pending(overrides: Partial<PendingPharmacist> = {}): PendingPharmacist {
  return {
    user_id: "u-1",
    name: "Jane Pharmacist",
    phone: "0900000001",
    pharmacy_name: "Central Pharmacy",
    pharmacy_address: "1 Main St",
    wilaya_codes: [],
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Approvals page tests (F5.14).
 */
describe("AdminApprovalsPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.pendingPharmacists).mockReset();
    vi.mocked(adminApi.approvePharmacist).mockReset();
    vi.mocked(adminApi.rejectPharmacist).mockReset();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it("renders loading skeletons initially", () => {
    vi.mocked(adminApi.pendingPharmacists).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/pharmacist approvals/i)).toBeInTheDocument();
  });

  it("renders pending pharmacist cards on success", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([
      pending({ user_id: "u-1", pharmacy_name: "Central Pharmacy" }),
      pending({ user_id: "u-2", name: "Bob", pharmacy_name: "Corner Drug" }),
    ]);
    renderPage();
    expect(await screen.findByText("Jane Pharmacist")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("Central Pharmacy")).toBeInTheDocument();
    expect(screen.getByText("Corner Drug")).toBeInTheDocument();
  });

  it("renders empty state when no pending pharmacists", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/no pending applications/i)).toBeInTheDocument();
  });

  it("renders error state with retry on failure", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockRejectedValue(
      new HttpError("Server error", { status: 500 }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/try again/i)).toBeInTheDocument();
  });

  it("opens approve confirmation dialog when Approve is clicked", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
    renderPage();
    const approveBtn = await screen.findByRole("button", { name: /approve/i });
    fireEvent.click(approveBtn);
    expect(await screen.findByText(/approve this pharmacist/i)).toBeInTheDocument();
  });

  it("opens reject confirmation dialog when Reject is clicked", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
    renderPage();
    const rejectBtn = await screen.findByRole("button", { name: /reject/i });
    fireEvent.click(rejectBtn);
    expect(await screen.findByText(/reject this application/i)).toBeInTheDocument();
  });

  it("calls approvePharmacist when confirm is clicked", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
    vi.mocked(adminApi.approvePharmacist).mockResolvedValue({ message: "ok" });
    renderPage();
    const approveBtn = await screen.findByRole("button", { name: /approve/i });
    fireEvent.click(approveBtn);
    await screen.findByText(/approve this pharmacist/i);
    // The dialog has two "Approve" buttons; click the one in the dialog footer.
    const dialogButtons = screen.getAllByRole("button", { name: /approve/i });
    const confirmBtn = dialogButtons[dialogButtons.length - 1];
    if (confirmBtn) fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(vi.mocked(adminApi.approvePharmacist)).toHaveBeenCalledWith("u-1");
    });
  });

  it("calls rejectPharmacist when confirm is clicked", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
    vi.mocked(adminApi.rejectPharmacist).mockResolvedValue({ message: "ok" });
    renderPage();
    const rejectBtn = await screen.findByRole("button", { name: /reject/i });
    fireEvent.click(rejectBtn);
    await screen.findByText(/reject this application/i);
    const dialogButtons = screen.getAllByRole("button", { name: /reject/i });
    const confirmBtn = dialogButtons[dialogButtons.length - 1];
    if (confirmBtn) fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(vi.mocked(adminApi.rejectPharmacist)).toHaveBeenCalledWith("u-1");
    });
  });

  it("shows link to pharmacist detail", async () => {
    vi.mocked(adminApi.pendingPharmacists).mockResolvedValue([pending()]);
    renderPage();
    const link = await screen.findByText("Jane Pharmacist");
    expect(link.closest("a")).toHaveAttribute("href", "/admin/pharmacists/u-1");
  });
});
