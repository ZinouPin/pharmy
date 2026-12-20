import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminUsersPage } from "@/pages/admin/users";
import { I18nProvider } from "@/i18n";
import { HttpError } from "@/api/client";
import type { AdminUserListItem } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      users: vi.fn(),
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
import { toast } from "sonner";

function renderPage(client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter>
          <AdminUsersPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function user(overrides: Partial<AdminUserListItem> = {}): AdminUserListItem {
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
 * Users page tests (F5.14).
 */
describe("AdminUsersPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.users).mockReset();
    vi.mocked(adminApi.suspend).mockReset();
    vi.mocked(adminApi.reactivate).mockReset();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  it("renders loading skeletons initially", () => {
    vi.mocked(adminApi.users).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: /users/i })).toBeInTheDocument();
  });

  it("renders user rows on success", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([
      user({ phone: "0900000002" }),
      user({ id: "u-2", phone: "0900000003" }),
    ]);
    renderPage();
    expect(await screen.findByText("0900000002")).toBeInTheDocument();
    expect(screen.getByText("0900000003")).toBeInTheDocument();
  });

  it("renders empty state when no users", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/no users/i)).toBeInTheDocument();
  });

  it("renders error state on failure", async () => {
    vi.mocked(adminApi.users).mockRejectedValue(
      new HttpError("Server error", { status: 500 }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("filters users by search term", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([
      user({ phone: "0900000002" }),
      user({ id: "u-2", phone: "0900000003" }),
    ]);
    renderPage();
    await screen.findByText("0900000002");
    const search = screen.getByLabelText(/search users/i);
    fireEvent.change(search, { target: { value: "0900000002" } });
    expect(screen.getByText("0900000002")).toBeInTheDocument();
    expect(screen.queryByText("0900000003")).not.toBeInTheDocument();
  });

  it("shows suspend button for active users", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user({ status: "active" })]);
    renderPage();
    expect(await screen.findByLabelText(/suspend 0900000002/i)).toBeInTheDocument();
  });

  it("shows reactivate button for suspended users", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user({ status: "suspended" })]);
    renderPage();
    expect(await screen.findByLabelText(/reactivate 0900000002/i)).toBeInTheDocument();
  });

  it("disables suspend for current admin user (self-suspend prevention)", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([
      user({ id: "admin-1", phone: "0900000001", status: "active" }),
    ]);
    renderPage();
    const suspendBtn = await screen.findByLabelText(/suspend 0900000001/i);
    expect(suspendBtn).toBeDisabled();
  });

  it("opens suspend confirmation dialog", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user({ status: "active" })]);
    renderPage();
    const suspendBtn = await screen.findByLabelText(/suspend 0900000002/i);
    fireEvent.click(suspendBtn);
    expect(await screen.findByText(/suspend this user/i)).toBeInTheDocument();
  });

  it("calls suspend when confirmed", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user({ status: "active" })]);
    vi.mocked(adminApi.suspend).mockResolvedValue({ message: "ok" });
    renderPage();
    const suspendBtn = await screen.findByLabelText(/suspend 0900000002/i);
    fireEvent.click(suspendBtn);
    await screen.findByText(/suspend this user/i);
    // Click the confirm button in the dialog (last matching button).
    const confirmBtns = screen.getAllByRole("button", { name: /suspend/i });
    const confirmBtn = confirmBtns[confirmBtns.length - 1];
    if (confirmBtn) fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(vi.mocked(adminApi.suspend)).toHaveBeenCalledWith("u-1");
    });
  });

  it("renders view link to user detail", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user()]);
    renderPage();
    const link = await screen.findByText("0900000002");
    expect(link.closest("a")).toHaveAttribute("href", "/admin/users/u-1");
  });

  it("renders role filter", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user()]);
    renderPage();
    expect(await screen.findByLabelText(/role/i)).toBeInTheDocument();
  });

  it("renders status filter", async () => {
    vi.mocked(adminApi.users).mockResolvedValue([user()]);
    renderPage();
    expect(await screen.findByLabelText(/status/i)).toBeInTheDocument();
  });
});
