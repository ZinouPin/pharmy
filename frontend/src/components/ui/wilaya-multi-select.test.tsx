import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { I18nProvider } from "@/i18n";
import { WilayaMultiSelect } from "@/components/ui/wilaya-multi-select";
import type { Wilaya } from "@/lib/algeria";

const mockWilayas: Wilaya[] = [
  { code: "16", name_fr: "Alger", region: 1 },
  { code: "31", name_fr: "Oran", region: 2 },
  { code: "06", name_fr: "Bejaia", region: 3 },
  { code: "19", name_fr: "Setif", region: 4 },
];

const mUseWilayas = vi.fn(() => ({
  wilayas: mockWilayas,
  isLoading: false,
  error: null,
}));

vi.mock("@/lib/algeria", async () => {
  const actual = await vi.importActual<typeof import("@/lib/algeria")>("@/lib/algeria");
  return {
    ...actual,
    useWilayas: () => mUseWilayas(),
  };
});

describe("WilayaMultiSelect", () => {
  beforeEach(() => {
    mUseWilayas.mockReturnValue({ wilayas: mockWilayas, isLoading: false, error: null });
  });

  function setup(value: string[] = [], props: Record<string, unknown> = {}) {
    const onChange = vi.fn();
    const view = render(
      <I18nProvider>
        <WilayaMultiSelect
          label="Wilayas"
          value={value}
          onChange={onChange}
          {...props}
        />
      </I18nProvider>,
    );
    return { onChange, view };
  }

  it("renders the label and placeholder", () => {
    setup();
    expect(screen.getByText("Wilayas")).toBeInTheDocument();
    expect(screen.getByText("Pick wilayas\u2026")).toBeInTheDocument();
  });

  it("shows the count when items are selected", () => {
    setup(["16", "31"]);
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("opens the popover on trigger click", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    const popover = screen.getByRole("dialog");
    expect(popover).toBeInTheDocument();
    expect(within(popover).getByText("Alger")).toBeInTheDocument();
  });

  it("renders all wilaya options when opened", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    const popover = screen.getByRole("dialog");
    for (const w of mockWilayas) {
      expect(within(popover).getByText(w.name_fr)).toBeInTheDocument();
    }
  });

  it("toggles a wilaya on click", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    await user.click(screen.getByRole("option", { name: /alger/i }));
    expect(onChange).toHaveBeenCalledWith(["16"]);
  });

  it("removes a wilaya when the chip X is clicked", async () => {
    const user = userEvent.setup();
    const { onChange } = setup(["16", "31"]);
    await user.click(screen.getByRole("button", { name: /remove alger/i }));
    expect(onChange).toHaveBeenCalledWith(["31"]);
  });

  it("clears all wilayas when clear-all is clicked", async () => {
    const user = userEvent.setup();
    const { onChange } = setup(["16", "31", "06"]);
    await user.click(screen.getByText("Clear all"));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("shows an error message", () => {
    setup([], { error: "Required" });
    expect(screen.getByText("Required")).toBeInTheDocument();
  });

  it("shows a hint when no error", () => {
    setup([], { hint: "Pick at least one" });
    expect(screen.getByText("Pick at least one")).toBeInTheDocument();
  });

  it("closes the popover on outside click", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape key", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is disabled when disabled prop is set", () => {
    setup([], { disabled: true });
    expect(screen.getByRole("button", { name: /wilayas/i })).toBeDisabled();
  });

  it("surfaces field errors and links them to the trigger", () => {
    setup([], { error: "Required" });
    const trigger = screen.getByRole("button", { name: /wilayas/i });
    const errorText = screen.getByRole("alert");
    expect(errorText).toHaveTextContent("Required");
    // The trigger is described by the error element so AT announces it.
    const describedBy = trigger.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(describedBy?.split(/\s+/)).toContain(errorText.id);
  });

  it("filters options by search", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /wilayas/i }));
    // cmdk renders the search input as a combobox whose accessible name is
    // computed from an internal labelledby label (not our aria-label), so we
    // target it by placeholder — the way a user would find it visually.
    const searchInput = screen.getByPlaceholderText(/search by wilaya/i);
    await user.type(searchInput, "oran");
    expect(screen.queryByText("Alger")).not.toBeInTheDocument();
    expect(screen.getByText("Oran")).toBeInTheDocument();
  });
});
