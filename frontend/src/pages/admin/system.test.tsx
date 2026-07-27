import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AdminSystemPage } from "@/pages/admin/system";
import { I18nProvider } from "@/i18n";

vi.mock("@/api/health", () => ({
  getLive: vi.fn(),
  getReady: vi.fn(),
}));

vi.mock("@/features/settings/MaintenanceCard", () => ({
  MaintenanceCard: () => <div data-testid="maintenance-card">Maintenance</div>,
}));

import { getLive, getReady } from "@/api/health";

function renderPage(client?: QueryClient) {
  const c = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={c}>
      <I18nProvider>
        <MemoryRouter>
          <AdminSystemPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/**
 * System / health page tests (F5.14).
 */
describe("AdminSystemPage", () => {
  beforeEach(() => {
    vi.mocked(getLive).mockReset();
    vi.mocked(getReady).mockReset();
  });

  it("renders the page title", () => {
    vi.mocked(getLive).mockImplementation(() => new Promise(() => {}));
    vi.mocked(getReady).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("heading", { name: /^system$/i })).toBeInTheDocument();
  });

  it("renders liveness section with OK status on success", async () => {
    vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
    vi.mocked(getReady).mockResolvedValue({
      status: "ok",
      checks: { database: "ok", migrations: "head123", scheduler: "running", retention: "ok (5 files 8h ago)" },
    });
    renderPage();
    // Liveness section renders a success status label "OK" (admin.system.statusOk).
    // Both liveness and readiness may show OK, so we expect at least one.
    const oks = await screen.findAllByText("OK");
    expect(oks.length).toBeGreaterThanOrEqual(1);
  });

  it("renders readiness checks on success", async () => {
    vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
      vi.mocked(getReady).mockResolvedValue({
        status: "ok",
        checks: { database: "ok", migrations: "abcdef1", scheduler: "running", retention: "ok (1 file 8h ago)" },
      });
      renderPage();
      expect(await screen.findByText(/database/i)).toBeInTheDocument();
      expect(screen.getByText(/migrations/i)).toBeInTheDocument();
      expect(screen.getByText(/scheduler/i)).toBeInTheDocument();
      expect(screen.getByText(/image retention/i)).toBeInTheDocument();
  });

  it("renders failure state when liveness probe fails", async () => {
    vi.mocked(getLive).mockRejectedValue(new Error("network"));
    vi.mocked(getReady).mockResolvedValue({
      status: "ok",
      checks: { database: "ok", migrations: "head", scheduler: "running", retention: "ok (1 file 8h ago)" },
    });
    renderPage();
    expect(await screen.findByText(/unable to check liveness/i)).toBeInTheDocument();
  });

  it("renders failure state when readiness probe fails", async () => {
    vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
    vi.mocked(getReady).mockRejectedValue(new Error("network"));
    renderPage();
    expect(await screen.findByText(/unable to check readiness/i)).toBeInTheDocument();
  });

  it("renders the maintenance card", () => {
    vi.mocked(getLive).mockImplementation(() => new Promise(() => {}));
    vi.mocked(getReady).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByTestId("maintenance-card")).toBeInTheDocument();
  });

  it("renders refresh button", () => {
    vi.mocked(getLive).mockImplementation(() => new Promise(() => {}));
    vi.mocked(getReady).mockImplementation(() => new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeInTheDocument();
  });

  describe("scheduler readiness card", () => {
    async function renderWithScheduler(scheduler: string) {
      vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
      vi.mocked(getReady).mockResolvedValue({
        status: "ok",
        checks: { database: "ok", migrations: "abcdef1", scheduler, retention: "ok (1 file 8h ago)" },
      });
      renderPage();
      return screen.findByTestId("scheduler-card");
    }

    function dotOf(card: HTMLElement): HTMLElement | null {
      return card.querySelector("span[aria-hidden='true']");
    }

    function statusOf(card: HTMLElement): string {
      return card.querySelector(".text-sm.font-medium")?.textContent ?? "";
    }

    it("shows green dot and OK when scheduler is running", async () => {
      const card = await renderWithScheduler("running");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(statusOf(card)).toBe("OK");
      expect(card).toHaveTextContent("running");
    });

    it("shows muted dot and OK when scheduler is disabled", async () => {
      const card = await renderWithScheduler("disabled");
      expect(dotOf(card)?.className).toContain("bg-muted-foreground");
      expect(statusOf(card)).toBe("OK");
      expect(card).toHaveTextContent("disabled");
    });

    it("shows red dot and Fail when scheduler is not running", async () => {
      const card = await renderWithScheduler("not running");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(statusOf(card)).toBe("Fail");
      expect(card).toHaveTextContent("not running");
    });

    it("shows red dot and Fail for an unexpected error string", async () => {
      const card = await renderWithScheduler("error: connection refused");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(statusOf(card)).toBe("Fail");
    });
  });

  describe("retention readiness card", () => {
    async function renderWithRetention(retention: string) {
      vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
      vi.mocked(getReady).mockResolvedValue({
        status: "ok",
        checks: { database: "ok", migrations: "abcdef1", scheduler: "running", retention },
      });
      renderPage();
      return screen.findByTestId("retention-card");
    }

    function dotOf(card: HTMLElement): HTMLElement | null {
      return card.querySelector("span[aria-hidden='true']");
    }

    it("shows green dot and OK when sweep has run", async () => {
      const card = await renderWithRetention("ok (5 files 8h ago)");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(card).toHaveTextContent("OK");
      expect(card).toHaveTextContent("5 files 8h ago");
    });

    it("shows green dot, OK, and a 'Next sweep in …' badge on a fresh deploy", async () => {
      // next_sweep_in:86400 = 24h to the next scheduled tick. The operator
      // should see "OK — Next sweep in 24h", not a red "Fail".
      const card = await renderWithRetention("next_sweep_in:86400");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(card).toHaveTextContent("OK");
      expect(card).toHaveTextContent(/Next sweep in 24h/i);
      // The raw wire marker must NOT be surfaced on the operator card.
      expect(card).not.toHaveTextContent("next_sweep_in:");
    });

    it("formats sub-hour next-sweep as minutes only (e.g. '45m')", async () => {
      const card = await renderWithRetention("next_sweep_in:2700");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(card).toHaveTextContent("OK");
      expect(card).toHaveTextContent(/Next sweep in 45m/i);
    });

    it("shows neutral dot and OK when the retention sweep is disabled (env=0)", async () => {
      const card = await renderWithRetention("disabled");
      expect(dotOf(card)?.className).toContain("bg-muted-foreground");
      expect(card).toHaveTextContent("OK");
      expect(card).toHaveTextContent("disabled");
    });

    it("shows red dot and Fail on error", async () => {
      const card = await renderWithRetention("error: database unavailable");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(card).toHaveTextContent("Fail");
    });

    it("shows red dot and Fail on the legacy 'no_sweep_yet' marker (overdue first tick)", async () => {
      // Kept as a regression: the legacy marker means the scheduled tick
      // has passed but the sweep still has not run. A future regression
      // that silently turns this green would hide a real fault.
      const card = await renderWithRetention("no_sweep_yet");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(card).toHaveTextContent("Fail");
      expect(card).toHaveTextContent("no_sweep_yet");
    });

    it("shows green dot and OK for 'ok (0 files 1m ago)' (sweep ran, nothing to delete)", async () => {
      const card = await renderWithRetention("ok (0 files 1m ago)");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(card).toHaveTextContent("OK");
    });
  });

  describe("migration readiness card", () => {
    async function renderWithMigrations(migrations: string) {
      vi.mocked(getLive).mockResolvedValue({ status: "ok", scheduler: "running" });
      vi.mocked(getReady).mockResolvedValue({
        status: "ok",
        checks: { database: "ok", migrations, scheduler: "running", retention: "ok (1 file 8h ago)" },
      });
      renderPage();
      return screen.findByTestId("migration-card");
    }

    function dotOf(card: HTMLElement): HTMLElement | null {
      return card.querySelector("span[aria-hidden='true']");
    }

    function statusOf(card: HTMLElement): string {
      return card.querySelector(".text-sm.font-medium")?.textContent ?? "";
    }

    it("shows green dot and OK for a valid migration head string", async () => {
      const card = await renderWithMigrations("s2t3u4v5w6x7");
      expect(dotOf(card)?.className).toContain("bg-success");
      expect(statusOf(card)).toBe("OK");
      expect(card).toHaveTextContent("s2t3u4v5w6x7");
    });

    it("shows red dot and Fail when the alembic_version table is empty", async () => {
      const card = await renderWithMigrations("alembic_version table empty");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(statusOf(card)).toBe("Fail");
      expect(card).toHaveTextContent("alembic_version table empty");
    });

    it("shows red dot and Fail for a migration head mismatch", async () => {
      const card = await renderWithMigrations("DB head 'abc' != expected ['xyz']");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(statusOf(card)).toBe("Fail");
    });

    it("shows red dot and Fail for an error string", async () => {
      const card = await renderWithMigrations("error: connection failed");
      expect(dotOf(card)?.className).toContain("bg-danger");
      expect(statusOf(card)).toBe("Fail");
    });
  });
});
