import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { AppShell } from "@/layouts/app-shell";

vi.mock("@/auth", () => ({
  useAuth: () => ({ status: "active", user: null, role: "patient" }),
}));

vi.mock("@/hooks/useNotifications", () => ({
  useUnreadCount: () => ({ data: { unread_count: 0 } }),
  useNotifications: () => ({ data: [], isLoading: false }),
  useMarkRead: () => ({ mutate: vi.fn() }),
  useMarkAllRead: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/theme", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }),
}));

function renderPatientShell() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <MemoryRouter initialEntries={["/patient/dashboard"]}>
          <AppShell navRole="patient" />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("AppShell patient bottom tab bar (narrow screens)", () => {
  it("shows the short 'Services' label on the Open Services tab", () => {
    renderPatientShell();
    const tabBar = screen.getByRole("navigation", { name: "Primary" });
    expect(within(tabBar).getByText("Services")).toBeInTheDocument();
    // The full two-word label must not render visibly inside the tab bar —
    // at ~64px per tab it wraps to two lines.
    expect(within(tabBar).queryByText("Open Services")).not.toBeInTheDocument();
  });

  it("keeps the full label as the tab's accessible name", () => {
    renderPatientShell();
    const tabBar = screen.getByRole("navigation", { name: "Primary" });
    expect(
      within(tabBar).getByRole("link", { name: "Open Services" }),
    ).toHaveAttribute("href", "/patient/open-services");
  });

  it("renders the short label on a single non-wrapping line", () => {
    renderPatientShell();
    const tabBar = screen.getByRole("navigation", { name: "Primary" });
    const label = within(tabBar).getByText("Services");
    expect(label.className).toMatch(/whitespace-nowrap/);
    expect(label.className).toMatch(/truncate/);
  });

  it("keeps the full 'Open Services' label in the desktop sidebar", () => {
    renderPatientShell();
    // Sidebar (desktop) + bottom tab (aria-label) both carry the full
    // string; the sidebar's visible text must stay unshortened.
    expect(screen.getByText("Open Services")).toBeInTheDocument();
  });
});
