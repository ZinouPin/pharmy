import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { I18nProvider } from "@/i18n";

const { mockDismissForever, mockPrompt, mockToast, mockToastDismiss } = vi.hoisted(() => {
  const mockDismissForever = vi.fn();
  const mockPrompt = vi.fn().mockResolvedValue("accepted");
  const mockToast = vi.fn();
  const mockToastDismiss = vi.fn();
  return { mockDismissForever, mockPrompt, mockToast, mockToastDismiss };
});

const mockHookState = vi.hoisted(() => ({
  mobile: false,
  ios: false,
  canInstall: false,
  dismissed: false,
  standalone: false,
  prompt: mockPrompt,
  dismissForever: mockDismissForever,
}));

vi.mock("@/hooks/useInstallPrompt", () => ({
  useInstallPrompt: () => mockHookState,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(
    (...args: unknown[]) => {
      mockToast(...args);
      return "toast-id";
    },
    { dismiss: mockToastDismiss },
  ),
  Toaster: () => null,
}));

vi.mock("@/components/pwa/IosAddToHomeModal", () => ({
  IosAddToHomeModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div>
        <h2>Install Pharmy on your iPhone</h2>
        <button onClick={onClose}>Got it</button>
      </div>
    ) : null,
}));

import { InstallPromptBridge } from "@/components/pwa/InstallPrompt";

function renderWithI18n(ui: ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

beforeEach(() => {
  vi.useFakeTimers();
  mockHookState.mobile = false;
  mockHookState.ios = false;
  mockHookState.canInstall = false;
  mockHookState.dismissed = false;
  mockHookState.standalone = false;
  mockToast.mockClear();
  mockToastDismiss.mockClear();
  mockPrompt.mockClear();
  mockDismissForever.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("InstallPromptBridge", () => {
  it("shows the fallback toast on desktop when beforeinstallprompt is unavailable", () => {
    renderWithI18n(<InstallPromptBridge />);

    vi.advanceTimersByTime(5000);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const [, options] = mockToast.mock.calls[0];
    expect(options.cancel).toBeDefined();
    expect(options.action).toBeUndefined();
  });

  it("does not show anything when the app is already standalone", () => {
    mockHookState.mobile = true;
    mockHookState.standalone = true;
    renderWithI18n(<InstallPromptBridge />);
    vi.advanceTimersByTime(5000);

    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not show anything when dismissed before", () => {
    mockHookState.mobile = true;
    mockHookState.dismissed = true;
    renderWithI18n(<InstallPromptBridge />);
    vi.advanceTimersByTime(5000);

    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the toast when canInstall is true on mobile", () => {
    mockHookState.mobile = true;
    mockHookState.canInstall = true;
    renderWithI18n(<InstallPromptBridge />);

    vi.advanceTimersByTime(3000);
    expect(mockToast).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(mockToast).toHaveBeenCalledTimes(1);

    const [, options] = mockToast.mock.calls[0];
    expect(options).toMatchObject({
      duration: 12000,
    });
  });

  it("clicking Install on the toast calls prompt()", () => {
    mockHookState.mobile = true;
    mockHookState.canInstall = true;
    renderWithI18n(<InstallPromptBridge />);
    vi.advanceTimersByTime(5000);

    const action = mockToast.mock.calls[0]?.[1]?.action;
    expect(action).toBeDefined();
    expect(typeof action.label).toBe("string");

    action.onClick();
    expect(mockPrompt).toHaveBeenCalledTimes(1);
  });

  it("clicking Not now does NOT call dismissForever (prompt reappears next visit)", () => {
    mockHookState.mobile = true;
    mockHookState.canInstall = true;
    renderWithI18n(<InstallPromptBridge />);
    vi.advanceTimersByTime(5000);

    const cancel = mockToast.mock.calls[0]?.[1]?.cancel;
    expect(cancel).toBeDefined();
    expect(typeof cancel.label).toBe("string");
    // No onClick handler — toast only closes, no persistence.
    expect(cancel.onClick).toBeUndefined();
    expect(mockDismissForever).not.toHaveBeenCalled();
  });

  it("shows the iOS modal for an iOS user without beforeinstallprompt", async () => {
    mockHookState.mobile = true;
    mockHookState.ios = true;
    renderWithI18n(<InstallPromptBridge />);

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    // Radix Dialog renders via Portal into document.body.
    // Check by text content rather than role to avoid Portal timing issues.
    // The text appears twice: once in the visible <h2> and once in the sr-only <p>.
    expect(screen.getAllByText("Install Pharmy on your iPhone").length).toBeGreaterThanOrEqual(1);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("pressing Got it on the iOS modal dismisses forever", async () => {
    mockHookState.mobile = true;
    mockHookState.ios = true;
    renderWithI18n(<InstallPromptBridge />);

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    const gotItButton = screen.getByText("Got it");
    fireEvent.click(gotItButton);

    expect(mockDismissForever).toHaveBeenCalledTimes(1);
  });

  it("shows a fallback toast for mobile users without beforeinstallprompt or iOS", () => {
    mockHookState.mobile = true;
    mockHookState.ios = false;
    mockHookState.canInstall = false;
    renderWithI18n(<InstallPromptBridge />);

    vi.advanceTimersByTime(3000);
    expect(mockToast).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(mockToast).toHaveBeenCalledTimes(1);

    // Fallback toast has only a cancel button with no onClick (closes toast only).
    const [, options] = mockToast.mock.calls[0];
    expect(options.cancel).toBeDefined();
    expect(typeof options.cancel.label).toBe("string");
    expect(options.cancel.onClick).toBeUndefined();
    expect(options.action).toBeUndefined();
    expect(mockDismissForever).not.toHaveBeenCalled();
  });

  it("shows the native install toast when canInstall flips from false to true before timer fires", () => {
    mockHookState.mobile = true;
    mockHookState.canInstall = false;
    const { rerender } = render(<I18nProvider><InstallPromptBridge /></I18nProvider>);

    // 1s into the 4s timer.
    vi.advanceTimersByTime(1000);
    expect(mockToast).not.toHaveBeenCalled();

    // beforeinstallprompt fires — canInstall flips to true.
    mockHookState.canInstall = true;
    // Re-render triggers effect cleanup + re-run with new canInstall.
    rerender(<I18nProvider><InstallPromptBridge /></I18nProvider>);

    // New 4s timer. Advance past old timer's remaining time + new timer.
    vi.advanceTimersByTime(5000);
    expect(mockToast).toHaveBeenCalledTimes(1);

    // Native install toast has both action (Install) and cancel (Not now).
    const [, options] = mockToast.mock.calls[0];
    expect(options.action).toBeDefined();
    expect(options.action.label).toBe("Install");
    expect(options.cancel).toBeDefined();
    expect(options.cancel.label).toBe("Not now");
  });
});
