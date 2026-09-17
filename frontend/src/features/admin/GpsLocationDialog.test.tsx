import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { I18nProvider } from "@/i18n";
import type { PharmacyAdmin } from "@/types/domain";

vi.mock("./GpsMapPicker", () => ({
  // Leaflet cannot run in jsdom: stub the picker with a button that
  // simulates a map pick. Real map behavior is covered by manual QA.
  GpsMapPicker: ({ onChange }: { onChange: (p: { lat: number; lng: number }) => void }) => (
    <button type="button" data-testid="gps-map-stub" onClick={() => onChange({ lat: 36.1, lng: 3.1 })}>
      pick
    </button>
  ),
}));

vi.mock("@/api", async () => {
  const actual = await vi.importActual<typeof import("@/api")>("@/api");
  return {
    ...actual,
    adminApi: {
      ...actual.adminApi,
      setGpsLocation: vi.fn(),
      clearGpsLocation: vi.fn(),
    },
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

import { adminApi } from "@/api";
import { GpsLocationDialog } from "./GpsLocationDialog";

function pharmacy(overrides: Partial<PharmacyAdmin> = {}): PharmacyAdmin {
  return {
    user_id: "u-1",
    phone: "0900000001",
    name: "Jane Pharmacist",
    pharmacy_name: "Central Pharmacy",
    pharmacy_address: "12 Rue Didouche Mourad, Alger",
    wilaya_codes: ["16"],
    status: "approved",
    phone_perk_granted: false,
    navigation_perk_granted: false,
    gps_latitude: null,
    gps_longitude: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function renderDialog(p: PharmacyAdmin | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider>{children}</I18nProvider>
    </QueryClientProvider>
  );
  return render(<GpsLocationDialog pharmacy={p} onClose={() => undefined} />, { wrapper });
}

beforeEach(() => {
  vi.mocked(adminApi.setGpsLocation).mockReset();
  vi.mocked(adminApi.clearGpsLocation).mockReset();
});

describe("GpsLocationDialog", () => {
  it("renders nothing when closed", () => {
    const { container } = renderDialog(null);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the visible address read-only with the separation note", () => {
    renderDialog(pharmacy());
    expect(screen.getByText("12 Rue Didouche Mourad, Alger")).toBeInTheDocument();
    expect(screen.getByText(/Visible Address ≠ GPS Location/)).toBeInTheDocument();
  });

  it("rejects out-of-range coordinates without calling the API", () => {
    renderDialog(pharmacy());
    fireEvent.change(screen.getByLabelText(/Latitude/), { target: { value: "91" } });
    fireEvent.change(screen.getByLabelText(/Longitude/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /Save GPS location/ }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(adminApi.setGpsLocation).not.toHaveBeenCalled();
  });

  it("saves valid typed coordinates", async () => {
    vi.mocked(adminApi.setGpsLocation).mockResolvedValue({
      user_id: "u-1",
      gps_latitude: 36.75,
      gps_longitude: 3.05,
      message: "GPS location set.",
    });
    renderDialog(pharmacy());
    fireEvent.change(screen.getByLabelText(/Latitude/), { target: { value: "36.75" } });
    fireEvent.change(screen.getByLabelText(/Longitude/), { target: { value: "3.05" } });
    fireEvent.click(screen.getByRole("button", { name: /Save GPS location/ }));
    await waitFor(() =>
      expect(adminApi.setGpsLocation).toHaveBeenCalledWith("u-1", 36.75, 3.05),
    );
  });

  it("applies a map pick to the coordinate inputs", () => {
    renderDialog(pharmacy());
    fireEvent.click(screen.getByTestId("gps-map-stub"));
    expect(screen.getByLabelText(/Latitude/)).toHaveValue("36.1");
    expect(screen.getByLabelText(/Longitude/)).toHaveValue("3.1");
  });

  it("prefills existing coordinates and clears via confirm", async () => {
    vi.mocked(adminApi.clearGpsLocation).mockResolvedValue({
      user_id: "u-1",
      gps_latitude: null,
      gps_longitude: null,
      message: "GPS location cleared.",
    });
    renderDialog(pharmacy({ gps_latitude: 36.5, gps_longitude: 3.2 }));
    expect(screen.getByLabelText(/Latitude/)).toHaveValue("36.5");
    fireEvent.click(screen.getByRole("button", { name: /^Clear GPS$/ }));
    // ConfirmDialog appears; confirm the destructive action.
    const confirms = screen.getAllByRole("button", { name: /^Clear GPS$/ });
    fireEvent.click(confirms[confirms.length - 1]);
    await waitFor(() =>
      expect(adminApi.clearGpsLocation).toHaveBeenCalledWith("u-1"),
    );
  });
});
