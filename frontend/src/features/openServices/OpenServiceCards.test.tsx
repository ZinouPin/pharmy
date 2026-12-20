import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { OpenEntryCard } from "@/features/openServices/OpenServiceCards";
import type { OpenEntryPatient } from "@/api/openServices";

const { mockSchedule } = vi.hoisted(() => ({ mockSchedule: vi.fn() }));

vi.mock("@/hooks/useOpenServices", () => ({
  usePatientEntrySchedule: (_id: string, enabled: boolean) => ({
    data: enabled ? mockSchedule() : undefined,
    isLoading: false,
  }),
}));

// The shared 30s tick is time-dependent by design; the card tests pin
// the SERVER verdict and neutralize the local refinement so they are
// deterministic at any hour.
vi.mock("@/features/openServices/scheduleDisplay", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@/features/openServices/scheduleDisplay")>();
  return { ...mod, isClosingSoonLocal: () => false, useScheduleTick: () => 0 };
});

function entry(overrides: Partial<OpenEntryPatient> = {}): OpenEntryPatient {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    kind: "dentist",
    name: "Dr. Benali",
    phone: "+213661234567",
    specialty: null,
    clinic_name: null,
    description: null,
    address: "5 Rue des Freres, Alger",
    wilaya_code: "16",
    distance_km: null,
    directions_url: null,
    is_currently_open: false,
    closes_at: null,
    closes_soon: false,
    next_opening_time: null,
    next_opening_weekday: null,
    next_opening_today: false,
    next_opening_tomorrow: false,
    closure_reason: null,
    ...overrides,
  };
}

function renderCard(e: OpenEntryPatient) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <OpenEntryCard entry={e} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("OpenEntryCard schedule status", () => {
  beforeEach(() => {
    mockSchedule.mockReset();
    mockSchedule.mockReturnValue({ periods: [] });
  });

  it("shows OPEN with the closing time when more than an hour remains", () => {
    renderCard(entry({ is_currently_open: true, closes_at: "18:00" }));
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("Closes at 18:00")).toBeInTheDocument();
    expect(screen.queryByText(/closes soon/i)).not.toBeInTheDocument();
  });

  it("shows Closes soon when the server flags ≤ 60 minutes", () => {
    renderCard(entry({ is_currently_open: true, closes_at: "10:30", closes_soon: true }));
    expect(screen.getByText("Closes soon · 10:30")).toBeInTheDocument();
  });

  it("shows next opening today / tomorrow", () => {
    const { unmount } = renderCard(
      entry({ next_opening_time: "14:00", next_opening_weekday: 0, next_opening_today: true }),
    );
    expect(screen.getByText("Closed")).toBeInTheDocument();
    expect(screen.getByText("Opens today at 14:00")).toBeInTheDocument();
    unmount();
    renderCard(
      entry({ next_opening_time: "08:00", next_opening_weekday: 1, next_opening_tomorrow: true }),
    );
    expect(screen.getByText("Opens tomorrow at 08:00")).toBeInTheDocument();
  });

  it("shows the actual weekday when the next opening is further out", () => {
    renderCard(entry({ next_opening_time: "08:00", next_opening_weekday: 0 }));
    expect(screen.getByText("Opens Monday at 08:00")).toBeInTheDocument();
  });

  it("distinguishes temporary closure and holidays", () => {
    const { unmount } = renderCard(entry({ closure_reason: "closure" }));
    expect(screen.getByText("Temporarily closed")).toBeInTheDocument();
    unmount();
    renderCard(entry({ closure_reason: "holiday" }));
    expect(screen.getByText("Closed for holiday")).toBeInTheDocument();
  });

  it("shows a no-hours note when activated with an empty week", () => {
    renderCard(entry());
    expect(screen.getByText("No hours posted")).toBeInTheDocument();
  });

  it("expands weekly hours on demand", () => {
    mockSchedule.mockReturnValue({
      periods: [
        { weekday: 0, opens: "08:00", closes: "12:00" },
        { weekday: 0, opens: "14:00", closes: "18:00" },
      ],
    });
    const { container } = renderCard(entry({ is_currently_open: true, closes_at: "18:00" }));
    expect(screen.queryByText("Monday")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /view hours/i }));
    expect(screen.getByText("Monday")).toBeInTheDocument();
    expect(screen.getByText("08:00 – 12:00 · 14:00 – 18:00")).toBeInTheDocument();
    expect(screen.getByText("Tuesday")).toBeInTheDocument();
    // Today's row is highlighted inside the hours panel.
    const todayRow = container.querySelector("[data-today]");
    expect(todayRow).not.toBeNull();
    expect(todayRow?.className).toMatch(/bg-primary\/10/);
  });
});
