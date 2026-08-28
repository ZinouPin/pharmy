import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import { STORAGE_KEY, TERMS_VERSION } from "@/hooks/useTermsAcceptance";
import { TermsGate } from "@/components/legal/TermsGate";

function renderGate() {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <TermsGate />
        <div data-testid="behind">behind content</div>
      </I18nProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  document.body.style.overflow = "";
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  document.body.style.overflow = "";
});

describe("TermsGate", () => {
  it("hidden when already accepted", () => {
    localStorage.setItem(STORAGE_KEY, TERMS_VERSION);
    renderGate();
    expect(screen.queryByTestId("terms-gate")).not.toBeInTheDocument();
  });

  it("visible when not accepted", () => {
    renderGate();
    expect(screen.getByTestId("terms-gate")).toBeInTheDocument();
  });

  it("accept button disabled before requirements are met", () => {
    renderGate();
    const acceptBtn = screen.getByRole("button", { name: /أوافق|I Accept|J'accepte/ });
    expect(acceptBtn).toBeDisabled();
  });

  it("accept button remains disabled without checkbox even after scroll", async () => {
    renderGate();
    // Check before opening dialog — checkbox is accessible while dialog closed
    // Open dialog and scroll to bottom
    fireEvent.click(screen.getByRole("button", { name: /View Full Text|عرض النص الكامل|Voir le texte complet/ }));
    const scrollEl = await screen.findByTestId("terms-scroll");
    // Simulate reaching bottom
    Object.defineProperty(scrollEl, "scrollTop", { value: 1000, writable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 1100, writable: true });
    Object.defineProperty(scrollEl, "clientHeight", { value: 100, writable: true });
    fireEvent.scroll(scrollEl);
    // Close dialog to access accept button again (background is aria-hidden while dialog open)
    fireEvent.click(screen.getByRole("button", { name: /Close dialog/i }));
    const acceptBtn = screen.getByRole("button", { name: /أوافق|I Accept|J'accepte/ });
    expect(acceptBtn).toBeDisabled();
  });

  it("accept button becomes enabled after reaching bottom + checking checkbox (enforced order: view → agree)", async () => {
    renderGate();
    // Enforced order: must view/scroll first, then checkbox becomes enabled
    const checkboxBefore = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkboxBefore.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /View Full Text|عرض النص الكامل|Voir le texte complet/ }));
    const scrollEl = await screen.findByTestId("terms-scroll");
    Object.defineProperty(scrollEl, "scrollTop", { value: 1000, writable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 1100, writable: true });
    Object.defineProperty(scrollEl, "clientHeight", { value: 100, writable: true });
    fireEvent.scroll(scrollEl);

    // Close dialog to re-expose accept button and checkbox
    fireEvent.click(screen.getByRole("button", { name: /Close dialog/i }));

    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.disabled).toBe(false);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    const acceptBtn = screen.getByRole("button", { name: /أوافق|I Accept|J'accepte/ });
    expect(acceptBtn).not.toBeDisabled();
  });

  it("clicking accept writes the key and hides the gate", async () => {
    renderGate();
    // Step 1: view and scroll
    fireEvent.click(screen.getByRole("button", { name: /View Full Text|عرض النص الكامل|Voir le texte complet/ }));
    const scrollEl = await screen.findByTestId("terms-scroll");
    Object.defineProperty(scrollEl, "scrollTop", { value: 1000, writable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 1100, writable: true });
    Object.defineProperty(scrollEl, "clientHeight", { value: 100, writable: true });
    fireEvent.scroll(scrollEl);
    fireEvent.click(screen.getByRole("button", { name: /Close dialog/i }));
    // Step 2: agree
    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);

    const acceptBtn = screen.getByRole("button", { name: /أوافق|I Accept|J'accepte/ });
    fireEvent.click(acceptBtn);

    expect(localStorage.getItem(STORAGE_KEY)).toBe(TERMS_VERSION);
    // Gate should be gone after accept (useSyncExternalStore re-reads)
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("terms-gate")).not.toBeInTheDocument();
  });

  it("full-text dialog contains Article 1 and Article 107", async () => {
    renderGate();
    fireEvent.click(screen.getByRole("button", { name: /View Full Text|عرض النص الكامل|Voir le texte complet/ }));
    const scrollEl = await screen.findByTestId("terms-scroll");
    expect(scrollEl).toBeInTheDocument();
    // Inside dialog, TermsPage is rendered
    expect(document.getElementById("article-1")).not.toBeNull();
    expect(document.getElementById("article-107")).not.toBeNull();
  });

  it("background application cannot be interacted with while gate is active", () => {
    renderGate();
    const gate = screen.getByTestId("terms-gate");
    expect(gate.className).toContain("fixed");
    expect(gate.className).toContain("inset-0");
    expect(gate.className).toContain("z-[60]");
    expect(gate.getAttribute("aria-modal")).toBe("true");
    // body overflow should be hidden
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("has correct z-index above notification gate", () => {
    renderGate();
    const gate = screen.getByTestId("terms-gate");
    expect(gate.className).toContain("z-[60]");
  });
});
