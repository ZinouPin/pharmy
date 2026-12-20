import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { OpenServiceScheduleDialog } from "@/features/admin/OpenServiceScheduleDialog";
import { algiersTodayISO } from "@/features/openServices/scheduleDisplay";
import type { OpenEntryAdmin } from "@/api/openServices";

const { mockData, mockSave, mockAdd, mockDelete } = vi.hoisted(() => ({
  mockData: vi.fn(),
  mockSave: vi.fn(),
  mockAdd: vi.fn(),
  mockDelete: vi.fn(),
}));

vi.mock("@/hooks/useOpenServices", () => ({
  useAdminOpenSchedule: () => ({ data: mockData(), isLoading: false }),
  useSaveOpenSchedule: () => ({ mutate: mockSave, isPending: false }),
  useAddOpenException: () => ({ mutate: mockAdd, isPending: false }),
  useDeleteOpenException: () => ({ mutate: mockDelete, isPending: false }),
}));

const ENTRY: OpenEntryAdmin = {
  id: "33333333-3333-3333-3333-333333333333",
  kind: "dentist",
  name: "Dr. Benali",
  phone: "+213661234567",
  specialty: null,
  clinic_name: null,
  description: null,
  address: "5 Rue des Freres, Alger",
  gps_latitude: null,
  gps_longitude: null,
  wilaya_code: "16",
  is_open: true,
  is_active: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function renderDialog() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <OpenServiceScheduleDialog entry={ENTRY} open onClose={vi.fn()} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("OpenServiceScheduleDialog", () => {
  beforeEach(() => {
    mockData.mockReset();
    mockSave.mockReset();
    mockAdd.mockReset();
    mockDelete.mockReset();
    mockData.mockReturnValue({
      periods: [{ weekday: 0, opens: "08:00", closes: "12:00" }],
      exceptions: [],
    });
  });

  it("seeds day rows from the loaded schedule", () => {
    renderDialog();
    expect(screen.getByText("Monday")).toBeInTheDocument();
    expect(screen.getByDisplayValue("08:00")).toBeInTheDocument();
    expect(screen.getByDisplayValue("12:00")).toBeInTheDocument();
    // Tuesday has no periods → Closed switch.
    expect(
      screen.getByRole("switch", { name: "Tuesday" }),
    ).toHaveAttribute("aria-checked", "false");
  });

  it("adds a period and saves the complete week", () => {
    renderDialog();
    fireEvent.click(screen.getAllByRole("button", { name: /add period/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect(mockSave).toHaveBeenCalledTimes(1);
    const payload = mockSave.mock.calls[0][0] as {
      id: string;
      periods: { weekday: number; opens: string; closes: string }[];
    };
    expect(payload.id).toBe(ENTRY.id);
    expect(payload.periods).toEqual([
      { weekday: 0, opens: "08:00", closes: "12:00" },
      { weekday: 0, opens: "14:00", closes: "18:00" },
    ]);
  });

  it("closes today with one click (temporary closure)", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /close today/i }));
    expect(mockAdd).toHaveBeenCalledWith({
      id: ENTRY.id,
      date: algiersTodayISO(),
      reason: "closure",
    });
  });

  it("offers reopen when today is already closed, and lists holidays", () => {
    const today = algiersTodayISO();
    mockData.mockReturnValue({
      periods: [],
      exceptions: [{ id: "exc-1", date: today, reason: "closure" }],
    });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /reopen today/i }));
    expect(mockDelete).toHaveBeenCalledWith({
      entryId: ENTRY.id,
      exceptionId: "exc-1",
    });
  });

  it("adds a dated holiday exception", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText(/date/i), {
      target: { value: "2026-12-25" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^add closure$/i }));
    expect(mockAdd).toHaveBeenCalledWith(
      {
        id: ENTRY.id,
        date: "2026-12-25",
        reason: "holiday",
      },
      expect.anything(),
    );
  });
});
