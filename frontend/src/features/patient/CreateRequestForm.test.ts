import { describe, it, expect } from "vitest";

import { createRequestSchema, PROCESSING_MESSAGES } from "@/features/patient/CreateRequestForm";
import { MAX_IMAGE_BYTES } from "@/lib/imageValidation";

import { dictionary as en } from "@/i18n/locales/en";

function png(name = "rx.png", size = 1024): File {
  return new File([new Uint8Array(size)], name, { type: "image/png" });
}

describe("createRequestSchema (F3.2 validation)", () => {
  it("fails when the image is missing", () => {
    const res = createRequestSchema.safeParse({ description: "Aspirin", image: null });
    expect(res.success).toBe(false);
  });

  it("fails when the image is empty (0 bytes)", () => {
    const res = createRequestSchema.safeParse({ description: "x", image: png("a.png", 0) });
    expect(res.success).toBe(false);
  });

  it("fails when the image exceeds the size cap", () => {
    const res = createRequestSchema.safeParse({
      description: "x",
      image: png("big.png", MAX_IMAGE_BYTES + 1),
    });
    expect(res.success).toBe(false);
  });

  it("passes with a valid image and no description", () => {
    const res = createRequestSchema.safeParse({ description: "", image: png(), with_chifa: "with", wilaya_codes: ["19"] });
    expect(res.success).toBe(true);
  });

  it("passes with a valid image and a short description", () => {
    const res = createRequestSchema.safeParse({ description: "Amoxicillin 500mg", image: png(), with_chifa: "with", wilaya_codes: ["19"] });
    expect(res.success).toBe(true);
  });

  it("fails when no wilaya is selected", () => {
    const res = createRequestSchema.safeParse({ description: "x", image: png(), with_chifa: "with", wilaya_codes: [] });
    expect(res.success).toBe(false);
  });

  it("rejects a description over 1000 characters", () => {
    const res = createRequestSchema.safeParse({
      description: "x".repeat(1001),
      image: png(),
    });
    expect(res.success).toBe(false);
  });

  it("passes with full prescription mode and no description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "full",
      description: "",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(true);
  });

  it("fails with specific mode and empty description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "specific",
      description: "",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(false);
  });

  it("fails with specific mode and whitespace-only description", () => {
    const res = createRequestSchema.safeParse({
      prescription_mode: "specific",
      description: "   \n\t  ",
      image: png(),
      with_chifa: "with",
      wilaya_codes: ["19"],
    });
    expect(res.success).toBe(false);
  });
});

describe("PROCESSING_MESSAGES (server AI phase UX)", () => {
  it("has exactly 3 stages in the right order", () => {
    expect(PROCESSING_MESSAGES).toHaveLength(3);
    expect(PROCESSING_MESSAGES[0]).toBe("patient.newRequest.processing.aiAnalyzing");
    expect(PROCESSING_MESSAGES[1]).toBe("patient.newRequest.processing.aiVerifying");
    expect(PROCESSING_MESSAGES[2]).toBe("patient.newRequest.processing.aiFinalizing");
  });

  it("every processing key exists in the English locale", () => {
    for (const key of PROCESSING_MESSAGES) {
      // Navigate the nested path, e.g. "patient.newRequest.processing.aiAnalyzing"
      const parts = key.split(".");
      let value: unknown = en;
      for (const part of parts) {
        value = (value as Record<string, unknown>)[part];
      }
      expect(value).toBeTypeOf("string");
      expect((value as string).length).toBeGreaterThan(0);
    }
  });

  it("processing hint exists in the English locale", () => {
    const hint = (en.patient as Record<string, unknown>).newRequest as Record<string, unknown>;
    const processing = hint.processing as Record<string, unknown>;
    expect(processing.hint).toBeTypeOf("string");
    expect((processing.hint as string).length).toBeGreaterThan(0);
  });
});
