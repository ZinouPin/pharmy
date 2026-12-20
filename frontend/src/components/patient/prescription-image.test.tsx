import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PrescriptionImage } from "@/components/patient/prescription-image";
import { I18nProvider } from "@/i18n";
import type { UseObjectUrlError } from "@/hooks/useObjectUrl";

/**
 * PrescriptionImage tests.
 *
 * Mocks the `useObjectUrl` hook so the component renderings are independent
 * of the actual fetch path. Each test sets the return value to one of:
 * loading, success (url), or error (typed by kind so the message/Retry
 * path is exercised).
 */
const mUseObjectUrl = vi.fn();

vi.mock("@/hooks/useObjectUrl", () => ({
  useObjectUrl: () => mUseObjectUrl(),
}));

// Stable references so assertions can be reused.
const FAKE_URL = "blob:fake/abc";

function makeError(kind: UseObjectUrlError["kind"], message = "boom"): UseObjectUrlError {
  return { kind, message };
}

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("PrescriptionImage", () => {
  beforeEach(() => {
    mUseObjectUrl.mockReset();
  });

  function setupLoading() {
    mUseObjectUrl.mockReturnValue({
      url: null,
      loading: true,
      error: null,
      retry: vi.fn(),
    });
  }

  function setupSuccess(url = FAKE_URL) {
    mUseObjectUrl.mockReturnValue({
      url,
      loading: false,
      error: null,
      retry: vi.fn(),
    });
  }

  function setupError(err: UseObjectUrlError) {
    const retry = vi.fn();
    mUseObjectUrl.mockReturnValue({
      url: null,
      loading: false,
      error: err,
      retry,
    });
    return { retry };
  }

  it("renders a spinner while loading", () => {
    setupLoading();
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="prescription" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText(/loading prescription/i)).toBeInTheDocument();
  });

  it("renders the image when the hook returns a url", () => {
    setupSuccess();
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="My prescription" />);
    const img = screen.getByRole("img", { name: "My prescription" });
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", FAKE_URL);
  });

  it("renders the friendly timeout message + Retry button for kind='timeout'", async () => {
    const user = userEvent.setup();
    const { retry } = setupError(makeError("timeout"));
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="prescription" />);

    expect(
      screen.getByText(/the prescription photo is taking too long to load/i),
    ).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /retry/i });
    await user.click(button);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("renders the generic error message + Retry button for kind='network'", () => {
    setupError(makeError("network", "Network Error"));
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="prescription" />);
    expect(screen.getByText(/couldn't load the prescription image/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("renders the generic error message + Retry button for kind='http'", () => {
    setupError(makeError("http", "Not found"));
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="prescription" />);
    expect(screen.getByText(/couldn't load the prescription image/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("does not crash when both url and error are absent (defensive)", () => {
    // Should be unreachable in practice (loading=true while url is null),
    // but the component must still render something instead of throwing.
    mUseObjectUrl.mockReturnValue({
      url: null,
      loading: false,
      error: null,
      retry: vi.fn(),
    });
    renderWithI18n(<PrescriptionImage requestId="req-1" alt="prescription" />);
    // The error state path treats !url as an error and renders the alert
    // with the generic message + retry button.
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
