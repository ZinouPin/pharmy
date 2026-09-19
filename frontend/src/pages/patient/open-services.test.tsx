import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { PatientOpenServicesPage } from "@/pages/patient/open-services";
import type { OpenEntryPatient, OpenPharmacy } from "@/api/openServices";

const { mockPharmacies, mockEntries } = vi.hoisted(() => ({
  mockPharmacies: vi.fn(),
  mockEntries: vi.fn(),
}));

vi.mock("@/hooks/useOpenServices", () => ({
  useOpenServicesPharmacies: (_filters: unknown, enabled: boolean) => ({
    data: enabled ? mockPharmacies() : [],
    isLoading: false,
  }),
  useOpenServicesEntries: (_filters: unknown, enabled: boolean) => ({
    data: enabled ? mockEntries() : [],
    isLoading: false,
  }),
  usePatientLocation: () => ({ status: "idle", coords: null, request: vi.fn() }),
  // The entry card lazily fetches weekly hours only when expanded.
  usePatientEntrySchedule: () => ({ data: undefined, isLoading: false }),
}));

vi.mock("@/lib/algeria", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/algeria")>();
  return {
    ...mod,
    useWilayas: () => ({
      wilayas: [
        { code: "16", name_fr: "Alger", region: 1 },
        { code: "31", name_fr: "Oran", region: 2 },
      ],
      isLoading: false,
      error: null,
    }),
  };
});

vi.mock("@/hooks/useProfile", () => ({
  usePatientProfile: () => ({ data: { default_wilaya_code: "16" } }),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "patient" }),
}));

const PHARMACY: OpenPharmacy = {
  pharmacy_name: "Pharmacie X",
  phone: "0550123456",
  pharmacy_address: "12 Rue Didouche, Alger",
  distance_km: 1.2,
  directions_url: "https://www.google.com/maps/dir/?api=1&destination=36.71,3.08",
};

const DENTIST: OpenEntryPatient = {
  id: "11111111-1111-1111-1111-111111111111",
  kind: "dentist",
  name: "Dr. Benali",
  phone: "+213661234567",
  specialty: "Orthodontics",
  clinic_name: null,
  description: "Braces and aligners.",
  address: "5 Rue des Freres, Alger",
  wilaya_code: "16",
  distance_km: null,
  directions_url: "https://www.google.com/maps/dir/?api=1&destination=5+Rue",
  is_currently_open: true,
  closes_at: "18:00",
  closes_soon: false,
  next_opening_time: null,
  next_opening_weekday: null,
  next_opening_today: false,
  next_opening_tomorrow: false,
  closure_reason: null,
};

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <PatientOpenServicesPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("PatientOpenServicesPage", () => {
  beforeEach(() => {
    mockPharmacies.mockReset();
    mockEntries.mockReset();
    mockPharmacies.mockReturnValue([]);
    mockEntries.mockReturnValue([]);
  });

  it("preselects the patient's saved default wilaya", () => {
    mockPharmacies.mockReturnValue([PHARMACY]);
    renderPage();
    // The mocked profile carries default_wilaya_code "16".
    expect(screen.getByLabelText(/wilaya/i)).toHaveValue("16");
    expect(screen.getByText("Pharmacie X")).toBeInTheDocument();
  });

  it("renders wilaya names (not bare codes) in the selector", () => {
    renderPage();
    expect(screen.getByRole("option", { name: "16 — Alger" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "31 — Oran" })).toBeInTheDocument();
  });

  it("lists open pharmacies with phone/address and no coordinates", () => {
    mockPharmacies.mockReturnValue([PHARMACY]);
    const { container } = renderPage();
    fireEvent.change(screen.getByLabelText(/wilaya/i), { target: { value: "16" } });
    expect(screen.getByText("Pharmacie X")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "0550123456" })).toHaveAttribute(
      "href",
      "tel:0550123456",
    );
    expect(screen.getByText("12 Rue Didouche, Alger")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /get directions/i })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/dir/?api=1&destination=36.71,3.08",
    );
    // Raw coordinates are never rendered as text.
    expect(container.textContent).not.toContain("36.71");
    expect(container.textContent).not.toContain("3.08");
  });

  it("shows the empty state when no pharmacy is open", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText(/wilaya/i), { target: { value: "16" } });
    expect(screen.getByText(/no pharmacy open/i)).toBeInTheDocument();
  });

  it("switches to dentists and renders specialty without coordinates", () => {
    mockEntries.mockReturnValue([DENTIST]);
    const { container } = renderPage();
    fireEvent.change(screen.getByLabelText(/wilaya/i), { target: { value: "16" } });
    fireEvent.click(screen.getByRole("tab", { name: /dentists/i }));
    expect(screen.getByText("Dr. Benali")).toBeInTheDocument();
    expect(screen.getByText("Orthodontics")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+213661234567" })).toHaveAttribute(
      "href",
      "tel:+213661234567",
    );
    expect(container.textContent).not.toMatch(/gps|latitude|longitude/i);
  });
});
