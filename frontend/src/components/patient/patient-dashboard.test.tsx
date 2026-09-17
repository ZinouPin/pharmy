import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import { PatientDashboardView } from "@/components/patient/patient-dashboard";
import type { PatientDashboard } from "@/types/domain";

vi.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({ data: [], isLoading: false }),
  useMarkRead: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "patient" }),
}));

const stats: PatientDashboard = {
  active_requests: 2,
  fulfilled_requests: 5,
  expired_requests: 1,
  cancelled_requests: 0,
  total_requests: 8,
};

function renderView() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <PatientDashboardView stats={stats} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("PatientDashboardView (modernized)", () => {
  it("renders stat values with their labels", () => {
    renderView();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("renders quick actions linking to the right routes", () => {
    renderView();
    expect(screen.getByRole("link", { name: /new request/i })).toHaveAttribute(
      "href",
      "/patient/request/new",
    );
    expect(screen.getByRole("link", { name: /my requests/i })).toHaveAttribute(
      "href",
      "/patient/requests",
    );
  });

  it("renders the notifications card full-width with an empty state", () => {
    renderView();
    expect(
      screen.getByRole("heading", { name: /recent notifications/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view all/i })).toHaveAttribute(
      "href",
      "/patient/notifications",
    );
  });
});
