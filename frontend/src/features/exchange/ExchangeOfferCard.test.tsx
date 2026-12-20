import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import { ExchangeOfferCard } from "./ExchangeOfferCard";
import type { ExchangeListItem } from "./types";

function makeItem(overrides: Partial<ExchangeListItem> = {}): ExchangeListItem {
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
    pharmacy_name: "Pharmacie El Yasmine",
    pharmacy_address: "Rue Didouche, Alger",
    wilaya_display: "Alger",
    offers_count: 2,
    ...overrides,
  };
}

function renderCard(item: ExchangeListItem, props: Record<string, unknown> = {}) {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <ExchangeOfferCard exchange={item} {...props} />
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("ExchangeOfferCard", () => {
  it("renders medication, quantities, prices, pharmacy, and View link", () => {
    renderCard(makeItem());
    expect(screen.getByText("Amoxicillin 500 mg")).toBeInTheDocument();
    expect(screen.getByText("Amoxicillin")).toBeInTheDocument();
    expect(screen.getByText("GIVE")).toBeInTheDocument();
    expect(screen.getByText("50 boxes")).toBeInTheDocument();
    expect(screen.getByText(/Pharmacie El Yasmine/)).toBeInTheDocument();
    const view = screen.getByRole("link", { name: /view/i });
    expect(view).toHaveAttribute("href", "/pharmacist/exchange/ex-1");
  });

  it("shows the lot number when present, hidden otherwise", () => {
    renderCard(makeItem({ lot_number: "AB1234" }));
    expect(screen.getByText(/Lot: AB1234/)).toBeInTheDocument();
  });

  it("hides the lot line when absent", () => {
    renderCard(makeItem({ lot_number: null }));
    expect(screen.queryByText(/Lot:/)).not.toBeInTheDocument();
  });

  it("marks NEED intent distinctly from GIVE", () => {
    renderCard(makeItem({ intent: "NEED" }));
    expect(screen.getByText("NEED")).toBeInTheDocument();
    expect(screen.queryByText("GIVE")).not.toBeInTheDocument();
  });

  it("shows Cancel only for active rows when showCancel, and calls onCancel with the id", () => {
    const onCancel = vi.fn();
    renderCard(makeItem({ status: "active" }), { showCancel: true, onCancel });
    const btn = screen.getByRole("button", { name: /cancel/i });
    fireEvent.click(btn);
    expect(onCancel).toHaveBeenCalledWith("ex-1");
  });

  it("hides Cancel for non-active rows", () => {
    renderCard(makeItem({ status: "cancelled" }), { showCancel: true, onCancel: vi.fn() });
    expect(screen.queryByRole("button", { name: /cancel/i })).not.toBeInTheDocument();
  });

  it("collapses long expiration lists behind show-more", () => {
    renderCard(
      makeItem({
        expirations: [
          { quantity: 20, expiration_date: "2027-03-01" },
          { quantity: 20, expiration_date: "2027-06-01" },
          { quantity: 10, expiration_date: "2027-09-01" },
        ],
      }),
    );
    expect(screen.getByRole("button", { name: /\+1 more/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /\+1 more/i }));
    expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
  });

  it("renders a dash for missing prices", () => {
    renderCard(makeItem({ price_per_box: null, total_price: null }));
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});
