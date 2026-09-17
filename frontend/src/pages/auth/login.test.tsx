import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { LoginPage } from "@/pages/auth/login";
import { I18nProvider } from "@/i18n";

const mockLogin = vi.fn();

vi.mock("@/auth", () => ({
  useAuth: () => ({ login: mockLogin }),
  LoginError: class LoginError extends Error {},
}));

vi.mock("@/hooks/useLockout", () => ({
  useLockout: () => ({
    locked: false,
    secondsLeft: 0,
    label: "00:00",
    start: vi.fn(),
    clear: vi.fn(),
  }),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <LoginPage />
      </I18nProvider>
    </MemoryRouter>,
  );
}

function fillCredentials() {
  fireEvent.change(screen.getByPlaceholderText("0XX XX XX XX XX"), {
    target: { value: "0612345678" },
  });
  fireEvent.change(screen.getByPlaceholderText("••••••••"), {
    target: { value: "Password1" },
  });
}

beforeEach(() => {
  mockLogin.mockReset();
  mockLogin.mockResolvedValue({ role: "patient" });
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("LoginPage Remember-me", () => {
  it("renders the checkbox checked by default for first-time visitors", () => {
    renderPage();
    const box = screen.getByRole("checkbox", { name: /remember me/i });
    expect(box).toBeInTheDocument();
    expect(box).toBeChecked();
  });

  it("submits remember=true by default", async () => {
    renderPage();
    fillCredentials();
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin).toHaveBeenCalledWith("0612345678", "Password1", true);
  });

  it("submits remember=false when unchecked", async () => {
    renderPage();
    fillCredentials();
    fireEvent.click(screen.getByRole("checkbox", { name: /remember me/i }));
    expect(screen.getByRole("checkbox", { name: /remember me/i })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin).toHaveBeenCalledWith("0612345678", "Password1", false);
  });

  it("pre-checks from the last stored choice", () => {
    window.localStorage.setItem("pharmy.remember", "0");
    renderPage();
    expect(screen.getByRole("checkbox", { name: /remember me/i })).not.toBeChecked();
  });
});
