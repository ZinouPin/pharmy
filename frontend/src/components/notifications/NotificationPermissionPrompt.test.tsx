import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { I18nProvider } from "@/i18n";
import {
  NOTIFICATION_PROMPT_DISMISS_KEY,
  NotificationPermissionBridge,
} from "@/components/notifications/NotificationPermissionPrompt";

const mockHookState = vi.hoisted(() => ({
  permission: "default",
  supported: true,
  requestPermission: vi.fn((): Promise<NotificationPermission> => Promise.resolve("granted")),
}));

vi.mock("@/hooks/useNotificationPermission", () => ({
  useNotificationPermission: () => mockHookState,
}));

const { mockToast, mockToastDismiss } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  mockToastDismiss: vi.fn(),
}));

vi.mock("sonner", () => {
  const call = (...args: unknown[]) => {
    mockToast(...args);
    return "toast-id";
  };
  return {
    toast: Object.assign(call, {
      dismiss: mockToastDismiss,
      success: call,
      error: call,
    }),
    Toaster: () => null,
  };
});

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children, title }: { children: ReactNode; title: string }) => (
    <div>
      <h2>{title}</h2>
      {children}
    </div>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function renderBridge() {
  return render(
    <I18nProvider>
      <NotificationPermissionBridge />
    </I18nProvider>,
  );
}

function dispatchNotificationReceived() {
  act(() => {
    window.dispatchEvent(new Event("pharmy:notification-received"));
  });
}

beforeEach(() => {
  localStorage.clear();
  mockHookState.permission = "default";
  mockHookState.supported = true;
  mockHookState.requestPermission.mockClear();
  mockHookState.requestPermission.mockResolvedValue("granted");
  mockToast.mockClear();
  mockToastDismiss.mockClear();
});

afterEach(() => {
  localStorage.clear();
});

describe("NotificationPermissionBridge", () => {
  it("renders nothing when permission is already granted", () => {
    mockHookState.permission = "granted";
    renderBridge();
    dispatchNotificationReceived();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("renders nothing when notifications are unsupported", () => {
    mockHookState.supported = false;
    renderBridge();
    dispatchNotificationReceived();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("shows the soft prompt dialog after the first notification when permission is default", () => {
    renderBridge();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    dispatchNotificationReceived();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Get notified even when Pharmy is in the background")).toBeInTheDocument();
  });

  it("shows the dialog at most once per session", () => {
    renderBridge();
    dispatchNotificationReceived();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    dispatchNotificationReceived();
    // Still one dialog (the same one) — the full prompt must not stack.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("Enable calls requestPermission and confirms success with a toast", async () => {
    renderBridge();
    dispatchNotificationReceived();

    const enableButton = screen.getByRole("button", { name: "Enable notifications" });
    await act(() => {
      fireEvent.click(enableButton);
      return Promise.resolve();
    });

    expect(mockHookState.requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith("Browser notifications enabled");
  });

  it("shows a blocked error toast when the browser denies", async () => {
    mockHookState.requestPermission.mockResolvedValue("denied");
    renderBridge();
    dispatchNotificationReceived();

    const enableButton = screen.getByRole("button", { name: "Enable notifications" });
    await act(() => {
      fireEvent.click(enableButton);
      return Promise.resolve();
    });

    expect(mockToast).toHaveBeenCalledWith("Notifications are blocked in your browser settings");
  });

  it("Not now writes the dismissal timestamp and closes", () => {
    renderBridge();
    dispatchNotificationReceived();

    const notNowButton = screen.getByRole("button", { name: "Not now" });
    fireEvent.click(notNowButton);

    expect(localStorage.getItem(NOTIFICATION_PROMPT_DISMISS_KEY)).not.toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("within the 24h cooldown shows the small re-ask toast once per session", () => {
    localStorage.setItem(NOTIFICATION_PROMPT_DISMISS_KEY, String(Date.now()));
    renderBridge();

    dispatchNotificationReceived();
    expect(mockToast).toHaveBeenCalledTimes(1);
    const [title, options] = mockToast.mock.calls[0];
    expect(title).toBe("Get notified even when Pharmy is in the background");
    expect(options.action).toBeDefined();
    expect(options.action.label).toBe("Enable notifications");

    // A second notification must not re-toast in the same session.
    dispatchNotificationReceived();
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it("shows the full dialog again after the 24h cooldown expires", () => {
    localStorage.setItem(NOTIFICATION_PROMPT_DISMISS_KEY, String(Date.now() - 25 * 60 * 60 * 1000));
    renderBridge();

    dispatchNotificationReceived();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("the re-ask toast's Enable action requests permission", async () => {
    localStorage.setItem(NOTIFICATION_PROMPT_DISMISS_KEY, String(Date.now()));
    renderBridge();

    dispatchNotificationReceived();
    const [, options] = mockToast.mock.calls[0];
    await act(() => {
      options.action.onClick();
      return Promise.resolve();
    });

    expect(mockHookState.requestPermission).toHaveBeenCalledTimes(1);
  });
});
