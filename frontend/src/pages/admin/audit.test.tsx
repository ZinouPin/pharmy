import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminAuditPage } from "@/pages/admin/audit";
import { I18nProvider } from "@/i18n";
import { HttpError } from "@/api/client";
import type { AuditLog } from "@/types/domain";

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      auditLogs: vi.fn(),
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
          <AdminAuditPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function log(overrides: Partial<AuditLog> = {}): AuditLog {
  return {
    id: "log-1",
    actor_user_id: "u-1",
    action: "CREATE",
    entity_type: "user",
    entity_id: "u-2",
    details: '{"key": "value"}',
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * Audit page tests (F5.14).
 */
describe("AdminAuditPage", () => {
  beforeEach(() => {
    vi.mocked(adminApi.auditLogs).mockReset();
  });

  it("renders loading skeletons initially", () => {
    vi.mocked(adminApi.auditLogs).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: /audit logs/i })).toBeInTheDocument();
  });

  it("renders audit rows on success", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([log()]);
    renderPage();
    expect(await screen.findByText("CREATE")).toBeInTheDocument();
    expect(screen.getByText("user")).toBeInTheDocument();
  });

  it("renders empty state when no logs", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/no audit entries/i)).toBeInTheDocument();
  });

  it("renders error state on failure", async () => {
    vi.mocked(adminApi.auditLogs).mockRejectedValue(
      new HttpError("Server error", { status: 500 }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("expands row to show JSON details when clicked", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ details: '{"ip": "127.0.0.1", "method": "POST"}' }),
    ]);
    renderPage();
    const row = await screen.findByRole("button", { name: /audit entry: CREATE on user/i });
    fireEvent.click(row);
    expect(await screen.findByText(/127\.0\.0\.1/)).toBeInTheDocument();
  });

  it("collapses row when clicked again", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([log({ details: '{"ip": "1.2.3.4"}' })]);
    renderPage();
    const row = await screen.findByRole("button", { name: /audit entry: CREATE on user/i });
    fireEvent.click(row);
    expect(await screen.findByText(/1\.2\.3\.4/)).toBeInTheDocument();
    fireEvent.click(row);
    expect(screen.queryByText(/1\.2\.3\.4/)).not.toBeInTheDocument();
  });

  it("filters by search term", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ id: "log-1", action: "CREATE" }),
      log({ id: "log-2", action: "DELETE" }),
    ]);
    renderPage();
    await screen.findByText("CREATE");
    const search = screen.getByLabelText(/search audit logs/i);
    fireEvent.change(search, { target: { value: "delete" } });
    expect(screen.getByText("DELETE")).toBeInTheDocument();
    expect(screen.queryByText("CREATE")).not.toBeInTheDocument();
  });

  it("filters by actor", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ id: "log-1", actor_user_id: "admin-1" }),
      log({ id: "log-2", actor_user_id: "admin-2" }),
    ]);
    renderPage();
    await screen.findByText("admin-1");
    const actorInput = screen.getByLabelText(/filter by actor/i);
    fireEvent.change(actorInput, { target: { value: "admin-2" } });
    expect(screen.getByText("admin-2")).toBeInTheDocument();
    expect(screen.queryByText("admin-1")).not.toBeInTheDocument();
  });

  it("shows the actor name with the UUID beneath when resolved", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ id: "log-1", actor_user_id: "admin-1", actor_name: "Alice Admin" }),
    ]);
    renderPage();
    expect(await screen.findByText("Alice Admin")).toBeInTheDocument();
    // UUID kept as a muted sub-line (exact-filter workflow preserved).
    expect(screen.getByText("admin-1")).toBeInTheDocument();
  });

  it("falls back to the UUID when the actor name is missing", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ id: "log-1", actor_user_id: "admin-1", actor_name: null }),
    ]);
    renderPage();
    expect(await screen.findByText("admin-1")).toBeInTheDocument();
  });

  it("search matches actor names", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([
      log({ id: "log-1", actor_user_id: "admin-1", actor_name: "Alice Admin" }),
      log({ id: "log-2", actor_user_id: "admin-2", actor_name: "Bob Ops" }),
    ]);
    renderPage();
    await screen.findByText("Alice Admin");
    const search = screen.getByLabelText(/search audit logs/i);
    fireEvent.change(search, { target: { value: "bob" } });
    expect(screen.getByText("Bob Ops")).toBeInTheDocument();
    expect(screen.queryByText("Alice Admin")).not.toBeInTheDocument();
  });

  it("shows clear filters button when filters are active", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([log()]);
    renderPage();
    await screen.findByText("CREATE");
    const search = screen.getByLabelText(/search audit logs/i);
    fireEvent.change(search, { target: { value: "nomatch" } });
    expect(await screen.findByRole("button", { name: /clear filters/i })).toBeInTheDocument();
  });

  it("renders pagination controls", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([log()]);
    renderPage();
    expect(await screen.findByRole("button", { name: /previous/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next/i })).toBeInTheDocument();
  });

  it("disables previous button on first page", async () => {
    vi.mocked(adminApi.auditLogs).mockResolvedValue([log()]);
    renderPage();
    const prevBtn = await screen.findByRole("button", { name: /previous/i });
    expect(prevBtn).toBeDisabled();
  });
});
