import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/i18n";
import { CreateExchangeDialog } from "./CreateExchangeDialog";
import { lineTotal } from "./exchangeLines";

const { mockCreate, mockSearchMeds } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockSearchMeds: vi.fn(),
}));

vi.mock("@/api/exchange", () => ({
  exchangeApi: {
    searchMeds: (...args: unknown[]) => mockSearchMeds(...args),
    create: (payload: unknown) => mockCreate(payload),
  },
}));

const MEDS = [
  { code: "DZ-0001", name: "Amoxicillin", dci: "Amoxicillin", form: "", dosage: "" },
  { code: "DZ-0002", name: "Paracetamol", dci: "Paracetamol", form: "", dosage: "" },
];

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <CreateExchangeDialog open onOpenChange={() => undefined} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/** Pick a medication in the nth line editor (0-based). */
async function selectMedication(lineIndex: number, name: string) {
  const search = screen.getAllByPlaceholderText(/search medication/i)[lineIndex] as HTMLInputElement;
  fireEvent.change(search, { target: { value: name.slice(0, 4) } });
  // The option <li> wraps a real <button> — click the button itself,
  // since a click on the <li> never reaches the button's onClick.
  // Scope to this line's fieldset: other lines may already render
  // their own option lists with the same medication names.
  const fieldset = search.closest("fieldset")!;
  const option = await within(fieldset).findByRole("button", { name: new RegExp(`${name} \\(`, "i") });
  fireEvent.click(option);
  // The editor echoes the chosen name back into the search box.
  await waitFor(() => expect(search.value).toBe(name));
}

beforeEach(() => {
  mockCreate.mockReset();
  mockSearchMeds.mockReset();
  mockSearchMeds.mockResolvedValue(MEDS);
});

describe("CreateExchangeDialog (multi-line)", () => {
  it("submits lines with per-line lot/price/total/expiration, header summary and notes", async () => {
    mockCreate.mockResolvedValue({ id: "new-1" });
    renderDialog();
    await selectMedication(0, "Amoxicillin");

    fireEvent.change(screen.getByLabelText(/^lot$/i), { target: { value: "AB1" } });
    fireEvent.change(screen.getByLabelText(/price per box/i), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText(/expiration date/i), { target: { value: "2027-01-01" } });

    fireEvent.click(screen.getByRole("button", { name: /add medication/i }));
    await selectMedication(1, "Paracetamol");
    const qtys = screen.getAllByLabelText(/quantity \(boxes\)/i);
    fireEvent.change(qtys[1], { target: { value: "20" } });
    const ppbs = screen.getAllByLabelText(/price per box/i);
    fireEvent.change(ppbs[1], { target: { value: "100" } });
    const lots = screen.getAllByLabelText(/^lot$/i);
    fireEvent.change(lots[1], { target: { value: "CD2" } });

    fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: "Call before pickup" } });
    fireEvent.change(screen.getByLabelText(/valid until/i), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: /create exchange/i }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const payload = mockCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.intent).toBe("GIVE");
    const lines = payload.lines as Record<string, unknown>[];
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      medication_code: "DZ-0001",
      quantity: 10,
      price_per_box: 100,
      total_price: 1000,
      lot_number: "AB1",
    });
    expect(typeof lines[0].expiration_date).toBe("string");
    expect(lines[1]).toMatchObject({ medication_name: "Paracetamol", quantity: 20, price_per_box: 100, total_price: 2000, lot_number: "CD2" });
    // Header summary: summed quantity, grand total, notes as description.
    expect(payload.quantity).toBe(30);
    expect(payload.total_price).toBe(3000);
    expect(payload.description).toBe("Call before pickup");
  });

  it("shows the grand total across all lines", async () => {
    renderDialog();
    await selectMedication(0, "Amoxicillin");
    fireEvent.change(screen.getByLabelText(/price per box/i), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: /add medication/i }));
    await selectMedication(1, "Paracetamol");
    const ppbs = screen.getAllByLabelText(/price per box/i);
    fireEvent.change(ppbs[1], { target: { value: "50" } });

    const summary = screen.getByText(/total for all medications/i).parentElement!;
    expect(within(summary).getByText(/1,500/i)).toBeTruthy(); // 10×100 + 10×50
  });

  it("auto-calculates a line total from quantity × price, manual edits stick until next change", () => {
    renderDialog();

    const ppb = screen.getByLabelText(/price per box/i);
    const total = screen.getByLabelText(/total price/i);
    const qty = screen.getByLabelText(/quantity \(boxes\)/i);

    fireEvent.change(ppb, { target: { value: "120" } });
    expect(total).toHaveValue(1200); // 10 × 120
    fireEvent.change(qty, { target: { value: "25" } });
    expect(total).toHaveValue(3000); // 25 × 120

    // Manual overwrite sticks...
    fireEvent.change(total, { target: { value: "9999" } });
    expect(total).toHaveValue(9999);
    // ...until quantity/price change again, then it recomputes.
    fireEvent.change(ppb, { target: { value: "100" } });
    expect(total).toHaveValue(2500); // 25 × 100
  });

  it("blocks submit when a line has no medication", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /create exchange/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/each medication needs a product/i);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("switches intent to NEED via the pressed toggle", async () => {
    mockCreate.mockResolvedValue({ id: "new-2" });
    renderDialog();
    await selectMedication(0, "Amoxicillin");

    fireEvent.click(screen.getByRole("button", { name: /i need this/i }));
    fireEvent.change(screen.getByLabelText(/valid until/i), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: /create exchange/i }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    const payload = mockCreate.mock.calls[mockCreate.mock.calls.length - 1][0] as Record<string, unknown>;
    expect(payload.intent).toBe("NEED");
  });
});

describe("lineTotal", () => {
  it("typed total wins, quantity × price is the fallback, empty is 0", () => {
    expect(lineTotal({ qty: "10", ppb: "100", tp: "950" })).toBe(950);
    expect(lineTotal({ qty: "10", ppb: "100", tp: "" })).toBe(1000);
    expect(lineTotal({ qty: "10", ppb: "", tp: "" })).toBe(0);
    expect(lineTotal({ qty: "", ppb: "", tp: "" })).toBe(0);
  });
});
