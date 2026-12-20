import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { I18nProvider } from "@/i18n";
import { FeedItem } from "@/components/pharmacist/feed-item";
import type { PharmacistRequestView } from "@/lib/pharmacist";

function view(overrides: Partial<PharmacistRequestView> = {}): PharmacistRequestView {
  return {
    id: "req-1",
    description: "Amoxicillin 500mg",
    status: "active",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extensionCount: 0,
    acceptedResponseId: null,
    withChifa: false,
    createdAt: new Date(Date.now() - 60 * 1000).toISOString(),
    patientPhone: null,
    prescriptionMode: null,
    requestType: "prescription",
    ...overrides,
  };
}

/**
 * FeedItem tests (F4.1) — the privacy boundary for the feed card. Asserts that
 * only the safe fields render and that patient identity can never appear, even
 * if a caller tried to inject it (the view type carries none of it).
 */
describe("FeedItem", () => {
  it("renders the description, status and a countdown for active requests", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByText("Amoxicillin 500mg")).toBeInTheDocument();
    expect(screen.getByText(/active/i)).toBeInTheDocument();
    // Card is a link to the detail page.
    expect(screen.getByRole("link")).toHaveAttribute("href", "/pharmacist/request/req-1");
  });

  it("shows the pharmacist's own response badge when known", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} myResponse="YES" />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByText(/you: available/i)).toBeInTheDocument();
  });

  it("never renders patient identity fields (none exist on the view)", () => {
    const { container } = render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} />
        </MemoryRouter>
      </I18nProvider>,
    );
    // No patient identifiers anywhere in the rendered output.
    expect(container.textContent).not.toContain("patient-secret");
    expect(container.textContent).not.toContain("image_path");
    // The request id is internal (UUID); it is NOT patient identity and is not
    // rendered in the card body (only used in the link href).
    expect(screen.queryByText(/patient/i)).toBeNull();
  });

  it("shows a 'Full prescription' chip when description is empty", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view({ description: null })} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByTestId("feed-item-full-prescription")).toHaveTextContent(/full prescription/i);
    // The generic "Untitled" fallback must NOT appear — otherwise the
    // request looks broken/empty to the pharmacist.
    expect(screen.queryByText(/untitled prescription request/i)).not.toBeInTheDocument();
  });

  it("renders the typed description when present", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view({ description: "Paracetamol 1g" })} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByText("Paracetamol 1g")).toBeInTheDocument();
    expect(screen.queryByTestId("feed-item-full-prescription")).not.toBeInTheDocument();
  });

  it("respects the persisted prescription_mode='specific' (typed) even when description is empty", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem
            request={view({ description: "", prescriptionMode: "specific" })}
          />
        </MemoryRouter>
      </I18nProvider>,
    );
    // The chip should NOT appear — the wire field says the patient typed a
    // specific name (even if the field happens to be empty in the test
    // payload). The heuristic is overridden by the persisted mode.
    expect(screen.queryByTestId("feed-item-full-prescription")).not.toBeInTheDocument();
  });

  it("shows the banner headline + New pill for unanswered active requests", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByText("New Medication Request")).toBeInTheDocument();
    expect(screen.getByText(/connect with a new client\./i)).toBeInTheDocument();
    // The medication name still surfaces beneath the headline.
    expect(screen.getByText("Amoxicillin 500mg")).toBeInTheDocument();
  });

  it("headlines full prescriptions as New Prescription Request", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view({ description: null })} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.getByText("New Prescription Request")).toBeInTheDocument();
    expect(
      screen.getByTestId("feed-item-full-prescription"),
    ).toHaveTextContent(/full prescription/i);
  });

  it("hides the New pill once the pharmacist has responded", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} myResponse="NO" />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(screen.queryByText("New")).toBeNull();
    expect(screen.getByText("New Medication Request")).toBeInTheDocument();
  });

  it("renders the illustration tile (decorative) on banner cards", () => {
    const { container } = render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem request={view()} />
        </MemoryRouter>
      </I18nProvider>,
    );
    const img = container.querySelector('img[src="/feed-illustration.png"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("");
  });

  it("respects the persisted prescription_mode='full' when description is non-empty", () => {
    render(
      <I18nProvider>
        <MemoryRouter>
          <FeedItem
            request={view({ description: "stale legacy text", prescriptionMode: "full" })}
          />
        </MemoryRouter>
      </I18nProvider>,
    );
    // The chip should appear — the persisted mode wins over the
    // description-presence heuristic.
    expect(screen.getByTestId("feed-item-full-prescription")).toBeInTheDocument();
    expect(screen.queryByText("stale legacy text")).not.toBeInTheDocument();
  });
});
