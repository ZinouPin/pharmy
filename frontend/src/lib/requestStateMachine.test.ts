import { describe, it, expect } from "vitest";

import {
  allowedRequestActions,
  canAcceptResponse,
  canExtend,
  hasAction,
  isDeadlinePassed,
  toRequestStateInput,
  type RequestStateInput,
} from "@/lib/requestStateMachine";

/** Helper: build a state input at a fixed offset from now. */
function at(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

const base: RequestStateInput = {
  status: "active",
  expiresAt: at(60 * 60 * 1000), // 1h from now
  extensionCount: 0,
  acceptedResponseId: null,
};

describe("requestStateMachine", () => {
  /* ----------------------------- ACTIVE state ----------------------------- */
  describe("active request", () => {
    it("allows accept, view responses, and extend (when unused)", () => {
      const actions = allowedRequestActions(base);
      expect(actions).toContain("acceptResponse");
      expect(actions).toContain("viewResponses");
      expect(actions).toContain("extend");
    });

    it("drops extend once the single extension is used", () => {
      const actions = allowedRequestActions({ ...base, extensionCount: 1 });
      expect(actions).not.toContain("extend");
      // accept/view still allowed while active & not expired
      expect(actions).toContain("acceptResponse");
    });

    it("disallows accept once the deadline has passed (even if status=active)", () => {
      const expiredDeadline: RequestStateInput = {
        ...base,
        expiresAt: at(-1_000), // 1s ago
      };
      expect(canAcceptResponse(expiredDeadline)).toBe(false);
      const actions = allowedRequestActions(expiredDeadline);
      expect(actions).not.toContain("acceptResponse");
    });
  });

  /* --------------------------- FULFILLED state ---------------------------- */
  describe("fulfilled request", () => {
    it("allows viewing the accepted response, undoing fulfilment, and browsing responses", () => {
      const actions = allowedRequestActions({
        ...base,
        status: "fulfilled",
        acceptedResponseId: "resp-1",
      });
      expect(actions).toEqual([
        "viewAccepted",
        "undoFulfillment",
        "viewResponses",
      ]);
    });

    it("never allows extend or accept on a fulfilled request", () => {
      const input: RequestStateInput = {
        ...base,
        status: "fulfilled",
        acceptedResponseId: "resp-1",
      };
      expect(canExtend(input)).toBe(false);
      expect(canAcceptResponse(input)).toBe(false);
    });
  });

  /* ---------------------------- EXPIRED state ----------------------------- */
  describe("expired request", () => {
    it("allows create-similar, and extend when not yet used", () => {
      const actions = allowedRequestActions({ ...base, status: "expired" });
      expect(actions).toContain("createSimilar");
      expect(actions).toContain("extend"); // expired-but-revivable
    });

    it("drops extend if the extension was already used", () => {
      const actions = allowedRequestActions({
        ...base,
        status: "expired",
        extensionCount: 1,
      });
      expect(actions).toContain("createSimilar");
      expect(actions).not.toContain("extend");
    });
  });

  /* --------------------------- CANCELLED state ---------------------------- */
  describe("cancelled request", () => {
    it("only offers create-similar (terminal, no cancel endpoint)", () => {
      const actions = allowedRequestActions({ ...base, status: "cancelled" });
      expect(actions).toEqual(["createSimilar"]);
    });
  });

  /* --------------------------- pure predicates ---------------------------- */
  it("hasAction is consistent with allowedRequestActions", () => {
    expect(hasAction(base, "extend")).toBe(true);
    expect(hasAction({ ...base, status: "fulfilled" }, "extend")).toBe(false);
  });

  it("isDeadlinePassed flips at the deadline", () => {
    // 25ms cushion so Date.now() cannot advance past the deadline between the
    // two `new Date()` reads on slow CI runners (jsdom + vmThreads pool).
    expect(isDeadlinePassed({ ...base, expiresAt: at(25) })).toBe(false);
    expect(isDeadlinePassed({ ...base, expiresAt: at(-25) })).toBe(true);
  });

  it("toRequestStateInput maps a full request correctly", () => {
    const input = toRequestStateInput({
      id: "r1",
      patient_id: "p1",
      image_path: "x.jpg",
      description: "d",
      status: "active",
      expires_at: at(1000),
      extension_count: 0,
      accepted_response_id: null,
      created_at: at(-1000),
      with_chifa: false,
      prescription_mode: null,
      wilaya_codes: [],
      fulfillment_cycles: 0,
    });
    expect(input.status).toBe("active");
    expect(input.extensionCount).toBe(0);
    expect(input.fulfillmentCycles).toBe(0);
  });

  /* ---------- Phase 17 (extended): patient-fulfilled loop actions --------- */
  describe("pending_fulfillment — patient-confirm + undoFulfillment", () => {
    it("includes confirmFulfillment alongside cancelAcceptance", () => {
      const actions = allowedRequestActions({
        ...base,
        status: "pending_fulfillment",
        acceptedResponseId: "resp-1",
      });
      expect(actions).toContain("confirmFulfillment");
      expect(actions).toContain("cancelAcceptance");
      expect(actions).toContain("viewAccepted");
    });
  });

  describe("fulfilled — undoFulfillment always available", () => {
    it("includes undoFulfillment regardless of fulfillmentCycles", () => {
      // Cycle cap is enforced on confirm, not on undo. The undo path is
      // always available on a fulfilled request; backend may reject if
      // the request was already undone by the other party.
      const actions = allowedRequestActions({
        ...base,
        status: "fulfilled",
        acceptedResponseId: "resp-1",
        fulfillmentCycles: 2,
      });
      expect(actions).toContain("undoFulfillment");
    });
  });

  describe("active / expired / cancelled do NOT include the new actions", () => {
    it.each([
      ["active", null],
      ["expired", null],
      ["cancelled", null],
      ["active", "resp-1"], // technically invalid but shouldn't surface new actions
    ] as const)(
      "status=%s acceptedResponseId=%s has no confirm/undo",
      (status, acceptedResponseId) => {
        const actions = allowedRequestActions({
          ...base,
          status,
          acceptedResponseId,
        });
        expect(actions).not.toContain("confirmFulfillment");
        expect(actions).not.toContain("undoFulfillment");
      },
    );
  });
});
