import { describe, it, expect } from "vitest";

import { createRequestSchema } from "@/features/patient/CreateRequestForm";
import { MAX_IMAGE_BYTES } from "@/lib/imageValidation";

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
