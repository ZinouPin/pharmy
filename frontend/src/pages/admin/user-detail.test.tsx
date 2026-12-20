import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminUserDetailPage } from "@/pages/admin/user-detail";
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
      suspend: vi.fn(),
      reactivate: vi.fn(),
    },
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({
    user: { id: "admin-1", phone: "0900000001", role: "admin" },
    role: "admin",
    status: "active",
  }),
}));

import { adminApi } from "@/api";

function renderPage(userId = "u-1", client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter initialEntries={[`/admin/users/${userId}`]}>
          <Routes>
            <Route path="/admin/users/:id" element={<AdminUserDetailPage />} />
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
    phone: "0900000002",
    role: "patient",
    status: "active",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * User detail page tests (F5.14).
 */
describe("AdminUserDetailPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.userDetail).mockReset();
    vi.mocked(adminApi.suspend).mockReset();
    vi.mocked(adminApi.reactivate).mockReset();
  });

  it("renders loading skeleton initially", () => {
    vi.mocked(adminApi.userDetail).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: /^user$/i })).toBeInTheDocument();
  });

  it("renders profile on success", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    expect(await screen.findByText("0900000002")).toBeInTheDocument();
    expect(screen.getByText("Patient")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("renders error state on failure", async () => {
    vi.mocked(adminApi.userDetail).mockRejectedValue(
      new HttpError("Not found", { status: 404 }),
    );
    renderPage();
    expect(await screen.findByText(/we couldn.t find this user/i)).toBeInTheDocument();
  });

  it("shows suspend button for active user", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail({ status: "active" }));
    renderPage();
    expect(await screen.findByRole("button", { name: /suspend/i })).toBeInTheDocument();
  });

  it("shows reactivate button for suspended user", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail({ status: "suspended" }));
    renderPage();
    expect(await screen.findByRole("button", { name: /reactivate/i })).toBeInTheDocument();
  });

  it("opens suspend confirmation dialog", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail({ status: "active" }));
    renderPage();
    const suspendBtn = await screen.findByRole("button", { name: /suspend/i });
    fireEvent.click(suspendBtn);
    expect(await screen.findByText(/suspend this user/i)).toBeInTheDocument();
  });

  it("calls suspend when confirmed", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail({ status: "active" }));
    vi.mocked(adminApi.suspend).mockResolvedValue({ message: "ok" });
    renderPage();
    const suspendBtn = await screen.findByRole("button", { name: /suspend/i });
    fireEvent.click(suspendBtn);
    await screen.findByText(/suspend this user/i);
    // Click the confirm in the dialog footer (last suspend button).
    const buttons = screen.getAllByRole("button", { name: /suspend/i });
    const confirmBtn = buttons[buttons.length - 1];
    if (confirmBtn) fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(vi.mocked(adminApi.suspend)).toHaveBeenCalledWith("u-1");
    });
  });

  it("renders view history link", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    const links = await screen.findAllByRole("link", { name: /view audit history/i });
    expect(links.length).toBeGreaterThanOrEqual(1);
  });

  it("renders activity summary section", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(detail());
    renderPage();
    expect(await screen.findByText(/activity summary/i)).toBeInTheDocument();
  });

  it("disables suspend for current admin user (self-suspend prevention)", async () => {
    vi.mocked(adminApi.userDetail).mockResolvedValue(
      detail({ id: "admin-1", phone: "0900000001", status: "active" }),
    );
    renderPage("admin-1");
    const suspendBtn = await screen.findByRole("button", { name: /suspend/i });
    expect(suspendBtn).toBeDisabled();
  });
});
