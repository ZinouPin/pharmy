import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getDesktopPermission,
  isDesktopNotificationSupported,
  requestDesktopPermission,
  showDesktopNotification,
} from "@/lib/notificationsDesktop";

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock("@/routes", () => ({ router: { navigate: mockNavigate } }));

interface FakeNotificationInstance {
  title: string;
  options: NotificationOptions;
  onclick: ((ev: Event) => void) | null;
  close: ReturnType<typeof vi.fn>;
}

const fakeState = vi.hoisted(() => ({
  permission: "granted",
  instances: [] as FakeNotificationInstance[],
  showNotification: vi.fn(),
  vibrate: vi.fn(),
}));

function installNotificationApi(permission: NotificationPermission) {
  fakeState.permission = permission;
  class FakeNotification {
    static permission: NotificationPermission = permission;
    static requestPermission = vi.fn(
      (): Promise<NotificationPermission> => Promise.resolve(permission),
    );
    onclick: ((ev: Event) => void) | null = null;
    close = vi.fn();
    constructor(
      public title: string,
      public options: NotificationOptions,
    ) {
      fakeState.instances.push(this);
    }
  }
  vi.stubGlobal("Notification", FakeNotification);
}

function installNavigator(withSw: boolean, swReady?: Promise<unknown>) {
  const props: PropertyDescriptorMap = {
    vibrate: { value: fakeState.vibrate, configurable: true },
  };
  if (withSw) {
    props.serviceWorker = {
      value: { ready: swReady ?? Promise.resolve({ showNotification: fakeState.showNotification }) },
      configurable: true,
    };
  }
  vi.stubGlobal("navigator", Object.defineProperties({}, props));
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
}

async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  fakeState.instances.length = 0;
  fakeState.showNotification.mockReset();
  fakeState.showNotification.mockResolvedValue(undefined);
  fakeState.vibrate.mockReset();
  mockNavigate.mockReset();
  setVisibility("visible");
  // jsdom logs "Not implemented: window.focus" otherwise; the lib calls it
  // inside the notification click handler.
  vi.spyOn(window, "focus").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (document as { visibilityState?: string }).visibilityState;
});

describe("isDesktopNotificationSupported", () => {
  it("returns false when the Notification API is missing", () => {
    vi.stubGlobal("Notification", undefined);
    installNavigator(true);
    expect(isDesktopNotificationSupported()).toBe(false);
  });

  it("returns true when only the Notification API exists (direct-path fallback)", () => {
    installNotificationApi("granted");
    installNavigator(false);
    expect(isDesktopNotificationSupported()).toBe(true);
  });

  it("returns true when both APIs exist", () => {
    installNotificationApi("granted");
    installNavigator(true);
    expect(isDesktopNotificationSupported()).toBe(true);
  });
});

describe("getDesktopPermission", () => {
  it("returns 'unsupported' when the API is missing", () => {
    vi.stubGlobal("Notification", undefined);
    installNavigator(true);
    expect(getDesktopPermission()).toBe("unsupported");
  });

  it("mirrors Notification.permission", () => {
    installNotificationApi("default");
    installNavigator(true);
    expect(getDesktopPermission()).toBe("default");
  });
});

describe("requestDesktopPermission", () => {
  it("resolves with the browser's answer", async () => {
    installNotificationApi("granted");
    installNavigator(true);
    await expect(requestDesktopPermission()).resolves.toBe("granted");
  });

  it("resolves 'denied' without throwing when the API is missing", async () => {
    vi.stubGlobal("Notification", undefined);
    installNavigator(true);
    await expect(requestDesktopPermission()).resolves.toBe("denied");
  });
});

describe("showDesktopNotification", () => {
  const payload = {
    id: "n-1",
    type: "response_received",
    title: "Medication Available",
    message: "A pharmacy responded YES to your request.",
  };

  it("is a no-op when permission is not granted", () => {
    installNotificationApi("default");
    installNavigator(true);
    showDesktopNotification(payload, "/patient/request/abc");
    expect(fakeState.instances).toHaveLength(0);
    expect(fakeState.showNotification).not.toHaveBeenCalled();
  });

  it("is a no-op when the title is empty", () => {
    installNotificationApi("granted");
    installNavigator(true);
    showDesktopNotification({ ...payload, title: "   " }, "/patient/request/abc");
    expect(fakeState.instances).toHaveLength(0);
    expect(fakeState.showNotification).not.toHaveBeenCalled();
  });

  it("takes the service-worker path while backgrounded (audible, with vibration)", async () => {
    installNotificationApi("granted");
    installNavigator(true);
    setVisibility("hidden");

    showDesktopNotification(payload, "/patient/request/abc");

    await flushMicrotasks();
    expect(fakeState.instances).toHaveLength(0);
    expect(fakeState.showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = fakeState.showNotification.mock.calls[0] as [string, NotificationOptions];
    expect(title).toBe(payload.title);
    expect(options.body).toBe(payload.message);
    expect(options.silent).toBe(false);
    expect(options.tag).toBe(`${payload.type}:${payload.id}`);
    expect(options.data?.deepLink).toBe("/patient/request/abc");
    expect(fakeState.vibrate).toHaveBeenCalledWith([200, 100, 200]);
  });

  it("uses the direct page-level path while foregrounded (silent, no vibration)", () => {
    installNotificationApi("granted");
    installNavigator(true);
    setVisibility("visible");

    showDesktopNotification(payload, "/patient/request/abc");

    expect(fakeState.instances).toHaveLength(1);
    expect(fakeState.showNotification).not.toHaveBeenCalled();
    expect(fakeState.vibrate).not.toHaveBeenCalled();
    const [title, options] = [fakeState.instances[0].title, fakeState.instances[0].options];
    expect(title).toBe(payload.title);
    expect(options.silent).toBe(true);
  });

  it("falls back to the direct path when the service worker rejects", async () => {
    installNotificationApi("granted");
    installNavigator(true, Promise.reject(new Error("no active SW")));
    setVisibility("hidden");

    showDesktopNotification(payload, "/patient/request/abc");
    await flushMicrotasks();

    expect(fakeState.instances).toHaveLength(1);
    expect(fakeState.vibrate).toHaveBeenCalled();
  });

  it("uses the direct path when there is no service worker at all", () => {
    installNotificationApi("granted");
    installNavigator(false);
    setVisibility("hidden");

    showDesktopNotification(payload, "/patient/request/abc");

    expect(fakeState.instances).toHaveLength(1);
    expect(fakeState.showNotification).not.toHaveBeenCalled();
  });

  it("does not vibrate when the API is missing", () => {
    installNotificationApi("granted");
    vi.stubGlobal(
      "navigator",
      Object.defineProperties({}, { serviceWorker: { value: undefined, configurable: true } }),
    );
    setVisibility("hidden");

    showDesktopNotification(payload, "/patient/request/abc");
    expect(fakeState.vibrate).not.toHaveBeenCalled();
  });

  it("clicking a direct notification navigates the SPA router and closes it", async () => {
    installNotificationApi("granted");
    installNavigator(false);

    showDesktopNotification(payload, "/patient/request/abc");
    const instance = fakeState.instances[0];
    expect(instance).toBeDefined();

    instance.onclick?.(new Event("click"));
    await flushMicrotasks();

    expect(instance.close).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith("/patient/request/abc");
  });

  it("defaults a non-root deep link to '/'", () => {
    installNotificationApi("granted");
    installNavigator(false);

    showDesktopNotification(payload, "https://evil.example/phish");

    expect(fakeState.instances[0].options.data?.deepLink).toBe("/");
  });
});
