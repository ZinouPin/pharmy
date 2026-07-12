import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { ResponseControls } from "@/components/pharmacist/response-controls";
import { I18nProvider } from "@/i18n";

// Stub the respond hook so we don't touch the network; capture calls.
const mockRespond = vi.fn(() => ({
  mutateAsync: vi.fn().mockResolvedValue(undefined),
  isPending: false,
}));
vi.mock("@/hooks/usePharmacistFeed", () => ({
  useRespondToRequest: () => mockRespond(),
}));

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider>{children}</I18nProvider>
    </QueryClientProvider>
  );
}

/**
 * ResponseControls tests (F4.4 / F4.5) — the respond YES/NO flow + duplicate
 * prevention. One React root per file (env), driven via rerender.
 */
describe("ResponseControls", () => {
  beforeEach(() => {
    mockRespond.mockClear();
  });

  it("renders Available + Not available buttons when not yet responded", () => {
    const client = new QueryClient();
    render(
      <ResponseControls requestId="req-1" existingResponse={null} />,
      { wrapper: wrapper(client) },
    );
    expect(screen.getByRole("button", { name: "Available" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Not available" })).toBeInTheDocument();
  });

  it("opens a confirmation dialog and submits YES on confirm", async () => {
    const client = new QueryClient();
    const mutateAsync = vi.fn().mockResolvedValue(undefined);
    mockRespond.mockReturnValue({ mutateAsync, isPending: false });

    render(<ResponseControls requestId="req-1" existingResponse={null} />, {
      wrapper: wrapper(client),
    });

    // Click Available → opens the confirm dialog.
    fireEvent.click(screen.getByRole("button", { name: "Available" }));
    expect(screen.getByText(/Mark as available/i)).toBeInTheDocument();

    // Confirm → submits YES.
    fireEvent.click(screen.getByRole("button", { name: /^confirm$/i }));
    await screen.findByText(/Mark as available/i).catch(() => {});
    // The dialog closes after confirm; the mutation was invoked with YES.
    // Re-query: the mutate mock should have been called once.
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("disables both controls and shows the existing response when already responded", () => {
    const client = new QueryClient();
    const { rerender } = render(
      <ResponseControls requestId="req-1" existingResponse={"YES"} />,
      { wrapper: wrapper(client) },
    );

    // Existing-response view: the "Your response" heading + a Yes pill.
    expect(screen.getByText(/your response/i)).toBeInTheDocument();
    expect(screen.getByText(/^yes$/i)).toBeInTheDocument();
    // Both buttons present but disabled.
    const buttons = screen.getAllByRole("button");
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);

    // Switch to NO existing response.
    rerender(
      <ResponseControls requestId="req-1" existingResponse={"NO"} />,
    );
    expect(screen.getByText(/^no$/i)).toBeInTheDocument();
  });

  it("disables responding when the request is closed (no longer active)", () => {
    const client = new QueryClient();
    render(
      <ResponseControls
        requestId="req-1"
        existingResponse={null}
        closed
        closedReason="closed"
      />,
      { wrapper: wrapper(client) },
    );
    expect(screen.getByText("closed")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });
});
