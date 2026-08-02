import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { I18nProvider } from "@/i18n";
import { NotificationPermissionGate } from "@/components/notifications/NotificationPermissionGate";

const mockHookState = vi.hoisted(() => ({
  permission: "default",
  supported: true,
  requestPermission: vi.fn((): Promise<NotificationPermission> => Promise.resolve("granted")),
}));

vi.mock("@/hooks/useNotificationPermission", () => ({
  useNotificationPermission: () => mockHookState,
}));

const mockAuthState = vi.hoisted(() => ({
  user: { id: "u-1", role: "patient" },
}));

vi.mock("@/auth", () => ({
  useAuth: () => ({ user: mockAuthState.user }),
}));

const { mockToast, mockToastDismiss, mockToastSuccess } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  mockToastDismiss: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock("sonner", () => {
  const call = (...args: unknown[]) => {
    mockToast(...args);
    return "toast-id";
  };
  return {
    toast: Object.assign(call, {
      dismiss: mockToastDismiss,
      success: mockToastSuccess,
      error: call,
    }),
    Toaster: () => null,
  };
});

function renderGate() {
  return render(
    <I18nProvider>
      <NotificationPermissionGate />
    </I18nProvider>,
  );
}

beforeEach(() => {
  mockHookState.permission = "default";
  mockHookState.supported = true;
  mockHookState.requestPermission.mockReset();
  mockHookState.requestPermission.mockResolvedValue("granted");
  mockAuthState.user = { id: "u-1", role: "patient" };
  mockToast.mockClear();
  mockToastDismiss.mockClear();
  mockToastSuccess.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NotificationPermissionGate", () => {
  it("renders nothing while not authenticated", () => {
    mockAuthState.user = null;
    renderGate();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders nothing when permission is already granted", () => {
    mockHookState.permission = "granted";
    renderGate();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders nothing when notifications are unsupported (let the user in)", () => {
    mockHookState.permission = "unsupported";
    mockHookState.supported = false;
    renderGate();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the enable screen when permission is default", () => {
    renderGate();
    expect(screen.getByText("Notifications are required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable notifications" })).toBeInTheDocument();
  });

  it("requests permission on Enable and unlocks when granted", async () => {
    renderGate();
    fireEvent.click(screen.getByRole("button", { name: "Enable notifications" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockHookState.requestPermission).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).toHaveBeenCalledWith("Browser notifications enabled — welcome!");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the blocked screen instead of Enable when permission is denied", () => {
    mockHookState.permission = "denied";
    renderGate();
    expect(screen.getByText("Notifications are blocked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enable notifications" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("stays blocked when re-checked while still denied", async () => {
    mockHookState.requestPermission.mockResolvedValue("denied");
    mockHookState.permission = "denied";
    renderGate();

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockHookState.requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Notifications are blocked")).toBeInTheDocument();
  });

  it("unlocks when the user enables notifications in settings and re-checks", async () => {
    mockHookState.requestPermission.mockResolvedValue("denied");
    mockHookState.permission = "denied";
    renderGate();

    // User unblocks the site in browser settings while the gate is open.
    mockHookState.requestPermission.mockResolvedValue("granted");
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockToastSuccess).toHaveBeenCalledWith("Browser notifications enabled — welcome!");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("unlocks if the store reports granted on its own (browser event)", async () => {
    const { rerender } = renderGate();
    expect(screen.getByRole("button", { name: "Enable notifications" })).toBeInTheDocument();

    // Simulate the PermissionStatus 'change'/focus listener firing while the
    // page was backgrounded — the store flips without any click.
    mockHookState.permission = "granted";
    await act(async () => {
      rerender(
        <I18nProvider>
          <NotificationPermissionGate />
        </I18nProvider>,
      );
      await Promise.resolve();
    });

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});