import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { I18nProvider } from "@/i18n";
import { OpenStatusCard } from "@/features/pharmacist/OpenStatusCard";

const { mockMutate } = vi.hoisted(() => ({ mockMutate: vi.fn() }));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "pharmacist", status: "approved" }),
}));

vi.mock("@/hooks/useOpenStatus", () => ({
  useOpenStatus: () => ({ data: { is_open: false }, isLoading: false, isError: false }),
  useUpdateOpenStatus: () => ({ mutate: mockMutate, isPending: false }),
}));

function renderCard() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <OpenStatusCard />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("OpenStatusCard", () => {
  beforeEach(() => {
    mockMutate.mockReset();
  });

  it("renders the open/closed toggle with closed selected", () => {
    renderCard();
    expect(screen.getByRole("radio", { name: /^open$/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("radio", { name: /^closed$/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("sends the new flag when toggled", () => {
    renderCard();
    fireEvent.click(screen.getByRole("radio", { name: /^open$/i }));
    expect(mockMutate).toHaveBeenCalledWith(true);
  });

  it("explains the app-running requirement", () => {
    renderCard();
    expect(screen.getByText(/app is running/i)).toBeInTheDocument();
  });
});
