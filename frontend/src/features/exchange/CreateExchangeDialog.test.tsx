import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/i18n";
import { CreateExchangeDialog } from "./CreateExchangeDialog";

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

describe("CreateExchangeDialog", () => {
  it("submits the same payload shape as the previous form (GIVE, qty, prices, validity, expirations)", async () => {
    mockCreate.mockResolvedValue({ id: "new-1" });
    mockSearchMeds.mockResolvedValue([]);
    renderDialog();

    fireEvent.change(screen.getByLabelText(/quantity \(boxes\)/i, { selector: "#exchange-qty" }), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText(/price per box/i), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText(/valid until/i), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: /create exchange/i }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const payload = mockCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.intent).toBe("GIVE");
    expect(payload.quantity).toBe(25);
    expect(payload.price_per_box).toBe(120);
    expect(typeof payload.valid_until).toBe("string");
    expect(payload.expirations).toEqual([]);
  });

  it("switches intent to NEED via the pressed toggle", async () => {
    mockCreate.mockResolvedValue({ id: "new-2" });
    mockSearchMeds.mockResolvedValue([]);
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: /i need this/i }));
    fireEvent.change(screen.getByLabelText(/valid until/i), { target: { value: "2026-10-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: /create exchange/i }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    const payload = mockCreate.mock.calls[mockCreate.mock.calls.length - 1][0] as Record<string, unknown>;
    expect(payload.intent).toBe("NEED");
  });
});
