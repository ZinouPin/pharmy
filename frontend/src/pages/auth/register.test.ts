import { describe, it, expect } from "vitest";

import { schema } from "@/pages/auth/register";

const valid = {
  name: "Jane Doe",
  phone: "0612345678",
  password: "Password1",
  confirm: "Password1",
};

describe("register schema (password complexity + fields)", () => {
  it("accepts a strong password that meets every rule", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("rejects a password shorter than 8 characters", () => {
    expect(schema.safeParse({ ...valid, password: "Ab1", confirm: "Ab1" }).success).toBe(false);
  });

  it("rejects a password without an uppercase letter", () => {
    expect(schema.safeParse({ ...valid, password: "password1", confirm: "password1" }).success).toBe(false);
  });

  it("rejects a password without a lowercase letter", () => {
    expect(schema.safeParse({ ...valid, password: "PASSWORD1", confirm: "PASSWORD1" }).success).toBe(false);
  });

  it("rejects a password without a digit", () => {
    expect(schema.safeParse({ ...valid, password: "Password", confirm: "Password" }).success).toBe(false);
  });

  it("rejects mismatched confirm password", () => {
    expect(schema.safeParse({ ...valid, confirm: "Different1" }).success).toBe(false);
  });

  it("rejects an invalid phone number", () => {
    expect(schema.safeParse({ ...valid, phone: "12345" }).success).toBe(false);
  });

  it("rejects an empty name", () => {
    expect(schema.safeParse({ ...valid, name: "" }).success).toBe(false);
  });
});
