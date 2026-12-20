import { describe, it, expect } from "vitest";

import {
  toKpis,
  toPharmacistHistoryItem,
  toPharmacistRequestView,
  formatAcceptanceRate,
} from "@/lib/pharmacist";
import type {
  MedicationRequestPublicItem,
  MedicationRequestRead,
  PharmacistAnalytics,
} from "@/types/domain";

function publicItem(
  overrides: Partial<MedicationRequestPublicItem> = {},
): MedicationRequestPublicItem {
  return {
    id: "req-1",
    description: "Amoxicillin 500mg",
    status: "active",
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    extension_count: 0,
    accepted_response_id: null,
    with_chifa: true,
    prescription_mode: null,
    wilaya_codes: [],
    fulfillment_cycles: 0,
    created_at: new Date(Date.now() - 60 * 1000).toISOString(),
    patient: { id: "pat-1" },
    ...overrides,
  };
}

/** A FULL request payload (as returned by GET /responses/history) — carries
 *  patient_id + image_path that must NEVER reach a pharmacist UI surface. */
function fullRequest(overrides: Partial<MedicationRequestRead> = {}): MedicationRequestRead {
  return {
    id: "req-1",
    patient_id: "patient-secret-uuid",
    image_path: "medication_requests/secret-file.png",
    description: "Paracetamol",
    status: "fulfilled",
    expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
    extension_count: 1,
    accepted_response_id: "resp-9",
    with_chifa: true,
    prescription_mode: null,
    wilaya_codes: [],
    fulfillment_cycles: 0,
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

/**
 * Pharmacist domain-mapping tests (F4) — the privacy boundary.
 *
 * These guard the mandatory rule: a pharmacist UI model must NEVER carry
 * patient_id, image_path, or any user-identifying field, even when the source
 * DTO (MedicationRequestRead from /responses/history) includes them.
 */
describe("pharmacist domain mapping", () => {
  describe("toPharmacistRequestView", () => {
    it("copies the privacy-safe fields and patient phone", () => {
      const source = publicItem();
      const view = toPharmacistRequestView(source);
      expect(view).toEqual({
        id: "req-1",
        description: "Amoxicillin 500mg",
        status: "active",
        expiresAt: source.expires_at,
        extensionCount: 0,
        acceptedResponseId: null,
        withChifa: true,
        createdAt: source.created_at,
        patientPhone: null,
        prescriptionMode: null,
      });
    });

    it("exposes no raw user identity fields (patient_id, image_path, phone, name)", () => {
      const view = toPharmacistRequestView(
        publicItem({ description: "Insulin" }),
      );
      // The view type carries patientPhone but NOT patientName or raw identity.
      expect(view).not.toHaveProperty("patient_id");
      expect(view).not.toHaveProperty("image_path");
      expect(view).not.toHaveProperty("patientId");
      expect(view).not.toHaveProperty("phone");
      expect(view).not.toHaveProperty("patientName");
      expect(view.patientPhone).toBeNull();
    });
  });

  describe("toPharmacistHistoryItem", () => {
    it("maps the full request to a privacy-safe history item, attaching the response", () => {
      const item = toPharmacistHistoryItem(fullRequest(), {
        response_status: "YES",
        created_at: "2026-01-01T00:00:00.000Z",
      });
      expect(item.id).toBe("req-1");
      expect(item.description).toBe("Paracetamol");
      expect(item.status).toBe("fulfilled");
      expect(item.acceptedResponseId).toBe("resp-9");
      expect(item.responseStatus).toBe("YES");
    });

    it("never surfaces patient_id or image_path from the full DTO", () => {
      const item = toPharmacistHistoryItem(fullRequest(), null);
      expect(item).not.toHaveProperty("patient_id");
      expect(item).not.toHaveProperty("image_path");
      expect(item).not.toHaveProperty("patientId");
      // responseStatus is null when the response wasn't known this session.
      expect(item.responseStatus).toBeNull();
      expect(item.responseCreatedAt).toBeNull();
    });

    it("omits the response fields gracefully when undefined", () => {
      const item = toPharmacistHistoryItem(fullRequest());
      expect(item.responseStatus).toBeNull();
    });
  });

  describe("toKpis", () => {
    it("derives counts and the YES/total acceptance rate when no fulfilment data", () => {
      const analytics: PharmacistAnalytics = {
        total_responses: 10,
        yes_responses: 4,
        no_responses: 6,
        fulfilled_requests: 0,
      };
      const kpis = toKpis(analytics);
      expect(kpis.totalResponses).toBe(10);
      expect(kpis.acceptedResponses).toBe(4);
      expect(kpis.declinedResponses).toBe(6);
      // 4 yes of 10 total → 0.4
      expect(kpis.acceptanceRate).toBeCloseTo(0.4);
    });

    it("uses fulfilled/yes when fulfilment data is present", () => {
      const kpis = toKpis({
        total_responses: 10,
        yes_responses: 4,
        no_responses: 6,
        fulfilled_requests: 2,
      });
      // 2 fulfilled of 4 yes → 0.5
      expect(kpis.acceptanceRate).toBeCloseTo(0.5);
      expect(kpis.fulfilledRequests).toBe(2);
    });

    it("handles divide-by-zero (no responses) without NaN", () => {
      const kpis = toKpis({
        total_responses: 0,
        yes_responses: 0,
        no_responses: 0,
        fulfilled_requests: 0,
      });
      expect(kpis.acceptanceRate).toBe(0);
      expect(Number.isNaN(kpis.acceptanceRate)).toBe(false);
    });
  });

  describe("formatAcceptanceRate", () => {
    it("formats a fraction as a rounded percentage", () => {
      expect(formatAcceptanceRate(0.4)).toBe("40%");
      expect(formatAcceptanceRate(2 / 3)).toBe("67%");
    });
    it("clamps to 0% and 100%", () => {
      expect(formatAcceptanceRate(0)).toBe("0%");
      expect(formatAcceptanceRate(-0.5)).toBe("0%");
      expect(formatAcceptanceRate(1)).toBe("100%");
      expect(formatAcceptanceRate(1.5)).toBe("100%");
    });
  });
});
