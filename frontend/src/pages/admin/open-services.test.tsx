import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { AdminOpenServicesPage } from "@/pages/admin/open-services";
import type { OpenEntryAdmin } from "@/api/openServices";

const { mockList, mockSave, mockDisable } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockSave: vi.fn(),
  mockDisable: vi.fn(),
}));

vi.mock("@/hooks/useOpenServices", () => ({
  useAdminOpenEntries: () => ({ data: mockList(), isLoading: false, isError: false }),
  useSaveOpenEntry: () => ({ mutate: mockSave, isPending: false }),
  useDisableOpenEntry: () => ({ mutateAsync: mockDisable, isPending: false }),
}));

vi.mock("@/lib/algeria", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/algeria")>();
  return {
    ...mod,
    useWilayas: () => ({
      wilayas: [{ code: "16", name: "Alger" }],
      isLoading: false,
      error: null,
    }),
  };
});

const ENTRY: OpenEntryAdmin = {
  id: "22222222-2222-2222-2222-222222222222",
  kind: "dentist",
  name: "Dr. Benali",
  phone: "+213661234567",
  specialty: "Orthodontics",
  clinic_name: null,
  description: null,
  address: "5 Rue des Freres, Alger",
  gps_latitude: 36.7,
  gps_longitude: 3.06,
  wilaya_code: "16",
  is_open: true,
  is_active: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>
          <AdminOpenServicesPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("AdminOpenServicesPage", () => {
  beforeEach(() => {
    mockList.mockReset();
    mockSave.mockReset();
    mockDisable.mockReset();
    mockList.mockReturnValue([ENTRY]);
  });

  it("lists entries with open state and GPS marker", () => {
    renderPage();
    expect(screen.getByText("Dr. Benali")).toBeInTheDocument();
    expect(screen.getByText(/^open$/i)).toBeInTheDocument();
    expect(screen.getByText("GPS")).toBeInTheDocument();
  });

  it("switches kind tabs", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: /doctors/i }));
    expect(screen.getByRole("tab", { name: /doctors/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("opens the entry dialog for editing", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /edit entry/i }));
    expect(await screen.findByText(/visible address/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue("Dr. Benali")).toBeInTheDocument();
  });

  it("disables an entry after confirmation", async () => {
    mockDisable.mockResolvedValue({ ...ENTRY, is_active: false });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /disable$/i }));
    expect(await screen.findByText(/disable this entry/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /disable entry/i }));
    await screen.findByText("Dr. Benali");
    expect(mockDisable).toHaveBeenCalledWith(ENTRY.id);
  });
});
