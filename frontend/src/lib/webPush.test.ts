import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ensurePushSubscribed,
  isWebPushSupported,
  toSubscriptionPayload,
  urlBase64ToUint8Array,
} from "@/lib/webPush";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isWebPushSupported", () => {
  it("is false when PushManager is absent", () => {
    vi.stubGlobal("navigator", {});
    expect(isWebPushSupported()).toBe(false);
  });
});

describe("urlBase64ToUint8Array", () => {
  it("round-trips a base64url key", () => {
    const raw = new Uint8Array([4, 1, 2, 250, 0, 255, 16, 32]);
    const b64 = btoa(String.fromCharCode(...raw))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(urlBase64ToUint8Array(b64)).toEqual(raw);
  });
});

describe("toSubscriptionPayload", () => {
  it("extracts endpoint + keys", () => {
    const sub = {
      toJSON: () => ({
        endpoint: "https://push.example/abc",
        keys: { p256dh: "P", auth: "A" },
      }),
    } as unknown as PushSubscription;
    expect(toSubscriptionPayload(sub)).toEqual({
      endpoint: "https://push.example/abc",
      keys: { p256dh: "P", auth: "A" },
    });
  });

  it("returns null when keys are missing", () => {
    const sub = {
      toJSON: () => ({ endpoint: "https://push.example/abc" }),
    } as unknown as PushSubscription;
    expect(toSubscriptionPayload(sub)).toBeNull();
  });
});

describe("ensurePushSubscribed", () => {
  function installSw(subscribe: () => Promise<PushSubscription>) {
    const pushManager = {
      getSubscription: (): Promise<PushSubscription | null> =>
        Promise.resolve(null),
      subscribe,
    };
    vi.stubGlobal("navigator", {
      serviceWorker: { ready: Promise.resolve({ pushManager }) },
      userAgent: "test-agent",
    });
    vi.stubGlobal("PushManager", class {});
    class FakeNotification {
      static permission: NotificationPermission = "granted";
    }
    vi.stubGlobal("Notification", FakeNotification);
    Object.defineProperty(window, "PushManager", {
      value: class {},
      configurable: true,
    });
  }

  it("subscribes and registers with the backend", async () => {
    const fakeSub = {
      toJSON: () => ({
        endpoint: "https://push.example/new",
        keys: { p256dh: "P", auth: "A" },
      }),
    } as unknown as PushSubscription;
    installSw(() => Promise.resolve(fakeSub));
    const registerSubscription = vi.fn(() => Promise.resolve({}));
    const endpoint = await ensurePushSubscribed({
      getVapidKey: () => Promise.resolve({ public_key: "AQID" }),
      registerSubscription,
    });
    expect(endpoint).toBe("https://push.example/new");
    expect(registerSubscription).toHaveBeenCalledWith({
      endpoint: "https://push.example/new",
      keys: { p256dh: "P", auth: "A" },
      user_agent: "test-agent",
    });
  });

  it("returns null (never throws) when permission is not granted", async () => {
    installSw(() => Promise.reject(new Error("should not be called")));
    class DeniedNotification {
      static permission: NotificationPermission = "denied";
    }
    vi.stubGlobal("Notification", DeniedNotification);
    const registerSubscription = vi.fn(() => Promise.resolve({}));
    await expect(
      ensurePushSubscribed({
        getVapidKey: () => Promise.resolve({ public_key: "AQID" }),
        registerSubscription,
      }),
    ).resolves.toBeNull();
    expect(registerSubscription).not.toHaveBeenCalled();
  });

  it("returns null when subscribing throws", async () => {
    installSw(() => Promise.reject(new DOMException("blocked")));
    const registerSubscription = vi.fn(() => Promise.resolve({}));
    await expect(
      ensurePushSubscribed({
        getVapidKey: () => Promise.resolve({ public_key: "AQID" }),
        registerSubscription,
      }),
    ).resolves.toBeNull();
  });
});
