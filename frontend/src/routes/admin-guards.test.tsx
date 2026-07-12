import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { ReactNode } from "react";

import { RoleRoute, statusRedirectFor } from "@/routes/guards";
import type { UserRole, UserStatus } from "@/types/domain";

vi.mock("@/auth", () => ({
  useAuth: vi.fn(),
}));

import { useAuth } from "@/auth";
import type { AuthContextValue } from "@/auth/AuthContext";

function authedUser(role: UserRole): AuthContextValue {
  const status: UserStatus = role === "pharmacist" ? "approved" : "active";
  return {
    phase: "authed",
    user: {
      id: `${role}-1`,
      name: "Test",
      phone: "0990000999",
      role,
      status,
      created_at: new Date().toISOString(),
      token: "tok",
    },
    isAuthenticated: true,
    role,
    status,
    login: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
    updateUser: vi.fn(),
  };
}

function anonymousAuth(): AuthContextValue {
  return {
    phase: "anonymous",
    user: null,
    isAuthenticated: false,
    role: null,
    status: null,
    login: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
    updateUser: vi.fn(),
  };
}

function renderGuard(
  auth: AuthContextValue,
  path = "/admin",
  allowed: UserRole | UserRole[] = "admin",
  target: ReactNode = <div>Admin Content</div>,
) {
  vi.mocked(useAuth).mockReturnValue(auth);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<div>Login Page</div>} />
        <Route path="/patient/dashboard" element={<div>Patient Home</div>} />
        <Route path="/pharmacist/feed" element={<div>Pharmacist Home</div>} />
        <Route path="/admin" element={<RoleRoute allow={allowed}>{target}</RoleRoute>} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Route guard tests (F5.10 / F5.14) — verify admin routes are protected by RoleRoute.
 */
describe("admin route guards (F5.10)", () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReset();
  });

  it("redirects anonymous users to /login", () => {
    renderGuard(anonymousAuth());
    expect(screen.getByText("Login Page")).toBeInTheDocument();
    expect(screen.queryByText("Admin Content")).not.toBeInTheDocument();
  });

  it("redirects patient users to their home", () => {
    renderGuard(authedUser("patient"));
    expect(screen.getByText("Patient Home")).toBeInTheDocument();
    expect(screen.queryByText("Admin Content")).not.toBeInTheDocument();
  });

  it("redirects pharmacist users to their home", () => {
    renderGuard(authedUser("pharmacist"));
    expect(screen.getByText("Pharmacist Home")).toBeInTheDocument();
    expect(screen.queryByText("Admin Content")).not.toBeInTheDocument();
  });

  it("allows admin users to see admin content", () => {
    renderGuard(authedUser("admin"));
    expect(screen.getByText("Admin Content")).toBeInTheDocument();
  });

  it("shows a loading splash during session bootstrap", () => {
    vi.mocked(useAuth).mockReturnValue({
      ...anonymousAuth(),
      phase: "loading",
    });
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route
            path="/admin"
            element={<RoleRoute allow="admin"><div>Admin Content</div></RoleRoute>}
          />
        </Routes>
      </MemoryRouter>,
    );
    // Loading splash has role=status.
    expect(document.querySelector('[role="status"]')).toBeInTheDocument();
  });
});

/**
 * statusRedirectFor pure-logic tests.
 */
describe("statusRedirectFor", () => {
  it("returns null for non-pharmacist roles (no gating)", () => {
    expect(statusRedirectFor("admin", "active", "/admin")).toBeNull();
    expect(statusRedirectFor("patient", "active", "/patient/dashboard")).toBeNull();
  });

  it("returns null for approved pharmacists on normal pages", () => {
    expect(statusRedirectFor("pharmacist", "approved", "/pharmacist/feed")).toBeNull();
  });

  it("allows pending pharmacists on safe pages", () => {
    expect(statusRedirectFor("pharmacist", "pending", "/pharmacist/pending")).toBeNull();
    expect(statusRedirectFor("pharmacist", "pending", "/pharmacist/profile")).toBeNull();
  });

  it("redirects pending pharmacists away from feed", () => {
    expect(statusRedirectFor("pharmacist", "pending", "/pharmacist/feed")).toBe(
      "/pharmacist/pending",
    );
  });

  it("redirects rejected pharmacists to pending page", () => {
    expect(statusRedirectFor("pharmacist", "rejected", "/pharmacist/feed")).toBe(
      "/pharmacist/pending",
    );
  });

  it("redirects suspended pharmacists to pending page", () => {
    expect(statusRedirectFor("pharmacist", "suspended", "/pharmacist/responses")).toBe(
      "/pharmacist/pending",
    );
  });

  it("returns null for null role/status", () => {
    expect(statusRedirectFor(null, null, "/anywhere")).toBeNull();
  });
});
