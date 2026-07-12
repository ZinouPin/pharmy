import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

import { RequestResponses } from "@/components/patient/request-responses";
import { I18nProvider } from "@/i18n";
import type { MedicationRequestRead, PatientResponseItem } from "@/types/domain";

function activeRequest(overrides: Partial<MedicationRequestRead> = {}): MedicationRequestRead {
  return {
    id: "req-1",
    patient_id: "p-1",
    image_path: "medication_requests/x.png",
    description: "Amoxicillin",
    status: "active",
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extension_count: 0,
    accepted_response_id: null,
    with_chifa: false,
    prescription_mode: "specific",
    wilaya_codes: [],
    fulfillment_cycles: 0,
    created_at: new Date(Date.now() - 60 * 1000).toISOString(),
    ...overrides,
  };
}

function yes(id: string, agoMs = 60_000): PatientResponseItem {
  return { id, response_status: "YES", created_at: new Date(Date.now() - agoMs).toISOString() };
}
function no(id: string, agoMs = 30_000): PatientResponseItem {
  return { id, response_status: "NO", created_at: new Date(Date.now() - agoMs).toISOString() };
}

/**
 * RequestResponses tests (F3.9 / F3.10).
 *
 * One React root per file on this environment (see useFilePreview.test.tsx
 * note). We walk scenarios with a single root via rerender.
 */
describe("RequestResponses", () => {
  it("sorts YES first, accepts available responses, then updates on fulfill + empty state", () => {
    const onAccept = vi.fn();

    // Single root: start empty -> empty state.
    const { rerender } = render(
      <I18nProvider>
        <RequestResponses request={activeRequest()} responses={[]} onAccept={onAccept} />
      </I18nProvider>,
    );
    expect(screen.getByText("No responses yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();

    // Add mixed responses: YES sorted before NO, newest YES first.
    rerender(
      <I18nProvider>
        <RequestResponses
          request={activeRequest()}
          responses={[yes("y-old", 120_000), yes("y-new", 10_000), no("n-1", 5_000)]}
          onAccept={onAccept}
        />
      </I18nProvider>,
    );
    const items = screen.getAllByRole("listitem");
    expect(items.length).toBe(3);
    // The first item is the newest YES (not "Not available").
    expect(within(items[0]!).queryByText("Not available")).toBeNull();

    // Exactly two Accept buttons (the two YES responses).
    const acceptButtons = screen.getAllByRole("button", { name: /accept/i });
    expect(acceptButtons).toHaveLength(2);

    // Clicking the first Accept invokes onAccept with a YES response.
    fireEvent.click(acceptButtons[0]!);
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept.mock.calls[0]?.[0]?.response_status).toBe("YES");

    // Fulfill the request: no more Accept buttons; the accepted one is badged.
    rerender(
      <I18nProvider>
        <RequestResponses
          request={activeRequest({ status: "fulfilled", accepted_response_id: "y-new" })}
          responses={[yes("y-old", 120_000), yes("y-new", 10_000), no("n-1", 5_000)]}
          onAccept={onAccept}
        />
      </I18nProvider>,
    );
    expect(screen.queryByRole("button", { name: /accept/i })).toBeNull();
    expect(screen.getByText("Accepted")).toBeInTheDocument();
  });
});
