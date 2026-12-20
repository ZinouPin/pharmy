import { describe, it, expect } from "vitest";

import { pharmacistSchema } from "@/pages/auth/register-pharmacist";

const validFile = new File(["proof"], "proof.png", { type: "image/png" });

const valid = {
  name: "Pharmacist",
  phone: "0612345678",
  password: "Password1",
  confirm: "Password1",
  pharmacy_name: "Pharmacie Centrale",
  pharmacy_address: "123 Main St",
  wilaya_codes: ["16"],
  proof_document: validFile,
  terms: "agree",
};

describe("pharmacist register schema (terms consent)", () => {
  it("accepts a complete application with Privacy & Policy consent", () => {
    expect(pharmacistSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects an application without Privacy & Policy consent", () => {
    const { terms: _omitted, ...withoutTerms } = valid;
    expect(pharmacistSchema.safeParse(withoutTerms).success).toBe(false);
    expect(pharmacistSchema.safeParse({ ...valid, terms: "" }).success).toBe(false);
  });

  it("accepts exactly 7 characters", () => {
    expect(
      pharmacistSchema.safeParse({ ...valid, password: "abcdefg", confirm: "abcdefg" }).success,
    ).toBe(true);
  });

  it("rejects 6 characters", () => {
    expect(
      pharmacistSchema.safeParse({ ...valid, password: "abcdef", confirm: "abcdef" }).success,
    ).toBe(false);
  });

  it("accepts lowercase-only and numbers-only passwords", () => {
    expect(
      pharmacistSchema.safeParse({ ...valid, password: "password", confirm: "password" }).success,
    ).toBe(true);
    expect(
      pharmacistSchema.safeParse({ ...valid, password: "1234567", confirm: "1234567" }).success,
    ).toBe(true);
  });
});
