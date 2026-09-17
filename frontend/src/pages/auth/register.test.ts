import { describe, it, expect } from "vitest";

import { schema } from "@/pages/auth/register";

const valid = {
  name: "Jane Doe",
  phone: "0612345678",
  password: "Password1",
  confirm: "Password1",
  terms: "agree",
};

describe("register schema (password length-only policy + fields)", () => {
  it("accepts a password that meets every rule", () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it("accepts exactly 7 characters", () => {
    expect(schema.safeParse({ ...valid, password: "abcdefg", confirm: "abcdefg" }).success).toBe(true);
  });

  it("rejects 6 characters", () => {
    expect(schema.safeParse({ ...valid, password: "abcdef", confirm: "abcdef" }).success).toBe(false);
  });

  it("rejects 3 characters", () => {
    expect(schema.safeParse({ ...valid, password: "abc", confirm: "abc" }).success).toBe(false);
  });

  it("accepts lowercase-only passwords", () => {
    expect(schema.safeParse({ ...valid, password: "password", confirm: "password" }).success).toBe(true);
  });

  it("accepts passwords without an uppercase letter", () => {
    expect(schema.safeParse({ ...valid, password: "password1", confirm: "password1" }).success).toBe(true);
  });

  it("accepts passwords without a digit", () => {
    expect(schema.safeParse({ ...valid, password: "Password", confirm: "Password" }).success).toBe(true);
  });

  it("accepts numbers-only passwords of 7+ characters", () => {
    expect(schema.safeParse({ ...valid, password: "1234567", confirm: "1234567" }).success).toBe(true);
  });

  it("rejects numbers-only passwords shorter than 7 characters", () => {
    expect(schema.safeParse({ ...valid, password: "123456", confirm: "123456" }).success).toBe(false);
  });

  it("accepts passwords with symbols", () => {
    expect(schema.safeParse({ ...valid, password: "bonjour!", confirm: "bonjour!" }).success).toBe(true);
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

  it("rejects registration without Privacy & Policy consent", () => {
    const { terms: _omitted, ...withoutTerms } = valid;
    expect(schema.safeParse(withoutTerms).success).toBe(false);
    expect(schema.safeParse({ ...valid, terms: "" }).success).toBe(false);
    expect(schema.safeParse({ ...valid, terms: "disagree" }).success).toBe(false);
  });

  it("accepts registration with Privacy & Policy consent", () => {
    expect(schema.safeParse({ ...valid, terms: "agree" }).success).toBe(true);
  });
});
