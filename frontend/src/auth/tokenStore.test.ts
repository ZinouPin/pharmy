import { describe, it, expect, beforeEach } from "vitest";

import { tokenStore } from "@/auth/tokenStore";

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("tokenStore remember-me choice (non-sensitive hint flag)", () => {
  it("returns null when never chosen and defaults callers to ON", () => {
    expect(tokenStore.getRememberChoice()).toBeNull();
  });

  it("round-trips the choice and clears it", () => {
    tokenStore.setRememberChoice(true);
    expect(tokenStore.getRememberChoice()).toBe(true);
    tokenStore.setRememberChoice(false);
    expect(tokenStore.getRememberChoice()).toBe(false);
    tokenStore.clearRememberChoice();
    expect(tokenStore.getRememberChoice()).toBeNull();
  });

  it("treats unexpected stored values as unset", () => {
    window.localStorage.setItem("pharmy.remember", "yes");
    expect(tokenStore.getRememberChoice()).toBeNull();
  });

  it("never stores the access token in localStorage", () => {
    tokenStore.set("secret-access-token");
    expect(window.localStorage.getItem("pharmy.token")).toBeNull();
    expect(window.sessionStorage.getItem("pharmy.token")).toBe("secret-access-token");
  });
});
