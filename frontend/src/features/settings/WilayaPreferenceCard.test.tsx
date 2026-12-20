import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { WilayaPreferenceCard } from "@/features/settings/WilayaPreferenceCard";
import { I18nProvider } from "@/i18n";
import type { PharmacistProfile } from "@/api/profile";

// sonner is mocked (no <Toaster /> in this test). The onSuccess test
// asserts on the spy directly — same pattern as
// useNotificationStream.test.tsx.
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

// ---------- Hook mocks ----------
// The card uses four hooks from @/hooks/useProfile and one from @/auth.
// We replace the whole module so we can drive `data` and capture the
// `mutate` payload without hitting the network.
const mUsePatientProfile = vi.fn();
const mUsePharmacistProfile = vi.fn();
const mUseUpdatePatientProfile = vi.fn();
const mUseUpdatePharmacistProfile = vi.fn();

vi.mock("@/hooks/useProfile", () => ({
  usePatientProfile: (...args: unknown[]) => mUsePatientProfile(...args),
  usePharmacistProfile: (...args: unknown[]) => mUsePharmacistProfile(...args),
  useUpdatePatientProfile: () => mUseUpdatePatientProfile(),
  useUpdatePharmacistProfile: () => mUseUpdatePharmacistProfile(),
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ role: "pharmacist", status: "approved" }),
}));

// Stub the cmdk-backed WilayaMultiSelect so the test focuses on the
// address-field contract added in this change. The card's wilaya field
// is tested by the existing useProfile hooks contract; the only NEW
// surface is the address Input.
vi.mock("@/components/ui/wilaya-multi-select", () => ({
  WilayaMultiSelect: ({
    value,
    onChange,
  }: {
    value: string[];
    onChange: (next: string[]) => void;
  }) => (
    <div data-testid="wilaya-multi-select">
      <span data-testid="wilaya-value">{value.join(",")}</span>
      <button
        type="button"
        onClick={() => onChange([...value, "06"])}
        data-testid="wilaya-add-06"
      >
        Add 06
      </button>
    </div>
  ),
}));

// Stub useWilayas with the single row the test cares about; the card
// only ever reads `findWilaya` for the patient branch, which isn't on
// screen here.
vi.mock("@/lib/algeria", async () => {
  const actual = await vi.importActual<typeof import("@/lib/algeria")>(
    "@/lib/algeria",
  );
  return {
    ...actual,
    useWilayas: () => ({
      wilayas: [],
      isLoading: false,
      error: null,
    }),
  };
});

function makeProfile(
  overrides: Partial<PharmacistProfile> = {},
): PharmacistProfile {
  return {
    wilaya_codes: ["19"],
    pharmacy_address: "1 Rue Initial",
    ...overrides,
  };
}

function renderCard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <WilayaPreferenceCard />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("WilayaPreferenceCard — pharmacist address field", () => {
  beforeEach(() => {
    mUsePatientProfile.mockReset();
    mUsePharmacistProfile.mockReset();
    mUseUpdatePatientProfile.mockReset();
    mUseUpdatePharmacistProfile.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("renders the address Input pre-populated with the server value", async () => {
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile({ pharmacy_address: "5 Avenue de la Republique" }),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    expect(address).toBeInstanceOf(HTMLInputElement);
    expect((address as HTMLInputElement).value).toBe(
      "5 Avenue de la Republique",
    );
  });

  it("Save is disabled when neither field is dirty (initial server state)", async () => {
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const save = await screen.findByRole("button", { name: /save/i });
    expect(save).toBeDisabled();
  });

  it("Save enables when only the address is edited (single-field change)", async () => {
    const user = userEvent.setup();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    await user.clear(address);
    await user.type(address, "New Address");
    const save = screen.getByRole("button", { name: /save/i });
    await waitFor(() => expect(save).not.toBeDisabled());
  });

  it("Save enables when only the wilaya is edited", async () => {
    const user = userEvent.setup();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    await user.click(await screen.findByTestId("wilaya-add-06"));
    const save = screen.getByRole("button", { name: /save/i });
    await waitFor(() => expect(save).not.toBeDisabled());
  });

  it("Save calls mutate with the FULL { wilaya_codes, pharmacy_address } pair (PUT = full state)", async () => {
    const user = userEvent.setup();
    const mutate = vi.fn();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate,
      isPending: false,
    });
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    await user.clear(address);
    await user.type(address, "  42 Boulevard Mohamed V  ");
    await user.click(screen.getByRole("button", { name: /save/i }));
    expect(mutate).toHaveBeenCalledTimes(1);
    // Address is trimmed before the mutation; the original wilaya set
    // (["19"]) is preserved.
    const payload = mutate.mock.calls[0]?.[0];
    expect(payload).toEqual({
      wilaya_codes: ["19"],
      pharmacy_address: "42 Boulevard Mohamed V",
    });
  });

  it("Save sends BOTH the new wilaya set AND the unchanged address when only the wilaya is edited", async () => {
    const user = userEvent.setup();
    const mutate = vi.fn();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile({
        wilaya_codes: ["19"],
        pharmacy_address: "Existing Address",
      }),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate,
      isPending: false,
    });
    renderCard();
    await user.click(await screen.findByTestId("wilaya-add-06"));
    await user.click(screen.getByRole("button", { name: /save/i }));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      wilaya_codes: ["19", "06"],
      pharmacy_address: "Existing Address",
    });
  });

  it("Save is disabled when the address is cleared to an empty string", async () => {
    const user = userEvent.setup();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    await user.clear(address);
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).toBeDisabled();
  });

  it("Save is disabled when the address is whitespace-only", async () => {
    const user = userEvent.setup();
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    await user.clear(address);
    await user.type(address, "     ");
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).toBeDisabled();
  });

  it("text over the 300-char cap is blocked by maxLength at the DOM level", async () => {
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
    renderCard();
    const address = (await screen.findByTestId(
      "pharmacist-address-input",
    )) as unknown as HTMLTextAreaElement;
    expect(address.maxLength).toBe(300);
  });

  it("onSuccess: shows the success toast", async () => {
    const user = userEvent.setup();
    let captured: { onSuccess?: () => void } = {};
    mUsePharmacistProfile.mockReturnValue({
      data: makeProfile(),
      isLoading: false,
    });
    mUseUpdatePharmacistProfile.mockImplementation(
      (): { mutate: (...args: unknown[]) => void; isPending: boolean } => ({
        mutate: (_payload, opts) => {
          captured = opts as { onSuccess?: () => void };
        },
        isPending: false,
      }),
    );
    renderCard();
    const address = await screen.findByTestId("pharmacist-address-input");
    await user.clear(address);
    await user.type(address, "new address");
    await user.click(screen.getByRole("button", { name: /save/i }));
    expect(captured.onSuccess).toBeDefined();
    captured.onSuccess?.();
    expect(toastSuccess).toHaveBeenCalledWith(
      expect.stringMatching(/saved/i),
    );
  });
});
