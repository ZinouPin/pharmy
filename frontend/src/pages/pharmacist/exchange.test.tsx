import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";

import { I18nProvider } from "@/i18n";
import { PharmacistExchangePage } from "./exchange";

const mockApi = vi.hoisted(() => ({
  marketplace: vi.fn(),
  my: vi.fn(),
  history: vi.fn(),
  cancel: vi.fn(),
  searchMeds: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/api/exchange", () => ({ exchangeApi: mockApi }));

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: "ex-1",
    intent: "GIVE",
    medication_code: "AMOX500",
    medication_name: "Amoxicillin 500 mg",
    medication_dci: "Amoxicillin",
    quantity: 50,
    price_per_box: 100,
    total_price: 5000,
    valid_until: "2026-09-15T18:30:00.000Z",
    status: "active",
    expirations: [],
    pharmacy_name: "Central Pharmacy",
    pharmacy_address: "12 Rue Didouche",
    wilaya_display: "Alger",
    offers_count: 0,
    ...overrides,
  };
}

function page(items: unknown[] = []) {
  const payload = { items, total: items.length, limit: 20, offset: 0 };
  mockApi.marketplace.mockResolvedValue(payload);
  mockApi.my.mockResolvedValue(payload);
  mockApi.history.mockResolvedValue(payload);
  mockApi.searchMeds.mockResolvedValue([]);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MemoryRouter>{children}</MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  return render(<PharmacistExchangePage />, { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PharmacistExchangePage empty states", () => {
  it("invites creating the first offer when nothing is posted (no filter)", async () => {
    page([]);
    await waitFor(() =>
      expect(screen.getByText(/Be the first to share stock/)).toBeInTheDocument(),
    );
    // CTA opens the create dialog.
    const panel = screen.getByRole("tabpanel");
    fireEvent.click(within(panel).getByRole("button", { name: /^Create Exchange$/ }));
    await waitFor(() => expect(screen.getByText(/New Exchange/)).toBeInTheDocument());
  });

  it("suggests adjusting the search only when a filter is active", async () => {
    page([]);
    await waitFor(() =>
      expect(screen.getByText(/Be the first to share stock/)).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByPlaceholderText(/Search medication/i), {
      target: { value: "amox" },
    });
    await waitFor(() =>
      expect(screen.getByText(/Try adjusting your search/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Be the first to share stock/)).not.toBeInTheDocument();
  });

  it("shows a results count when offers exist", async () => {
    page([item({ id: "a" }), item({ id: "b", medication_name: "Paracetamol" })]);
    await waitFor(() => expect(screen.getByText("Showing 2")).toBeInTheDocument());
    expect(screen.getByText("Amoxicillin 500 mg")).toBeInTheDocument();
  });
});
