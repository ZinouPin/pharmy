import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureNativeRegistered, isNativeApp, unregisterNativeToken } from "@/lib/nativePush";

const { mockCapacitor, mockPush } = vi.hoisted(() => ({
  mockCapacitor: { isNativePlatform: vi.fn(), getPlatform: vi.fn() },
  mockPush: {
    requestPermissions: vi.fn(),
    register: vi.fn(),
    addListener: vi.fn(),
  },
}));

vi.mock("@capacitor/core", () => ({ Capacitor: mockCapacitor }));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: mockPush,
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe("isNativeApp", () => {
  it("reflects Capacitor.isNativePlatform", () => {
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    expect(isNativeApp()).toBe(false);
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    expect(isNativeApp()).toBe(true);
  });

  it("is false when Capacitor throws (plain web)", () => {
    mockCapacitor.isNativePlatform.mockImplementation(() => {
      throw new Error("nope");
    });
    expect(isNativeApp()).toBe(false);
  });
});

describe("ensureNativeRegistered", () => {
  it("returns null on the web without touching push APIs", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    const register = vi.fn();
    await expect(ensureNativeRegistered(register)).resolves.toBeNull();
    expect(mockPush.requestPermissions).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("returns null on non-android native platforms", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("ios");
    const register = vi.fn();
    await expect(ensureNativeRegistered(register)).resolves.toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("returns null when permission is denied", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("android");
    mockPush.requestPermissions.mockResolvedValue({ receive: "denied" });
    const register = vi.fn();
    await expect(ensureNativeRegistered(register)).resolves.toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers the token server-side on grant", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("android");
    mockPush.requestPermissions.mockResolvedValue({ receive: "granted" });
    mockPush.addListener.mockImplementation((event: string, cb: (v: unknown) => void) => {
      if (event === "registration") cb({ value: "fcm-token-123" });
      return Promise.resolve({ remove: () => Promise.resolve() });
    });
    mockPush.register.mockResolvedValue(undefined);
    const register = vi.fn(() => Promise.resolve({}));
    await expect(ensureNativeRegistered(register)).resolves.toBe("fcm-token-123");
    expect(register).toHaveBeenCalledWith({
      platform: "android",
      token: "fcm-token-123",
      app_version: expect.any(String),
    });
  });
});

describe("unregisterNativeToken", () => {
  it("never throws and skips empty tokens", async () => {
    const unregister = vi.fn();
    await expect(unregisterNativeToken(unregister, "")).resolves.toBeUndefined();
    expect(unregister).not.toHaveBeenCalled();
    unregister.mockRejectedValueOnce(new Error("down"));
    await expect(unregisterNativeToken(unregister, "tok")).resolves.toBeUndefined();
  });
});
