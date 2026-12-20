import { describe, it, expect } from "vitest";
import { isFullPrescription } from "./prescription";

describe("isFullPrescription", () => {
  it("returns true for full prescription with no description", () => {
    expect(
      isFullPrescription({ description: null, prescription_mode: "full", request_type: "prescription" }),
    ).toBe(true);
  });

  it("returns true for full prescription mode even with typed description (notes)", () => {
    expect(
      isFullPrescription({ description: "Doliprane 500mg", prescription_mode: "full", request_type: "prescription" }),
    ).toBe(true);
  });

  it("returns false for specific prescription mode", () => {
    expect(
      isFullPrescription({ description: "Doliprane", prescription_mode: "specific", request_type: "prescription" }),
    ).toBe(false);
  });

  it("returns false for medication request with no description", () => {
    expect(
      isFullPrescription({ description: null, prescription_mode: "full", request_type: "medication" }),
    ).toBe(false);
  });

  it("returns false for medication request with typed description", () => {
    expect(
      isFullPrescription({ description: "Doliprane", prescription_mode: "specific", request_type: "medication" }),
    ).toBe(false);
  });

  it("returns false for medication request with camelCase requestType (pharmacist view)", () => {
    expect(
      isFullPrescription({ description: null, prescriptionMode: "full", requestType: "medication" }),
    ).toBe(false);
  });

  it("returns false for empty description medication request", () => {
    expect(
      isFullPrescription({ description: "", prescription_mode: "full", request_type: "medication" }),
    ).toBe(false);
  });

  it("falls back to heuristic for legacy NULL prescription_mode (no description = full)", () => {
    expect(
      isFullPrescription({ description: null, prescription_mode: null, request_type: "prescription" }),
    ).toBe(true);
  });

  it("falls back to heuristic for legacy NULL prescription_mode (has description = specific)", () => {
    expect(
      isFullPrescription({ description: "Advil", prescription_mode: null, request_type: "prescription" }),
    ).toBe(false);
  });

  it("returns true for no description when request_type is absent (backward compat)", () => {
    expect(
      isFullPrescription({ description: null, prescription_mode: "full" }),
    ).toBe(true);
  });
});
