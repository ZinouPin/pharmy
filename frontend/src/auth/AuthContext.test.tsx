/**
 * AuthContext Remember-me bootstrap tests.
 *
 * Mocks the network layer (authApi.me + trySilentRefresh) and asserts the
 * boot sequence: cached token -> validate; no token + remembered choice ->
 * single silent refresh; otherwise anonymous without any network call.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { User } from "@/types/domain";

const mockMe = vi.fn();
const mockRefresh = vi.fn();

vi.mock("@/api", () => ({
  authApi: {
    me: mockMe,
    login: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
  },
}));

vi.mock("@/api/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/api/client")>();
  return {
    ...original,
    trySilentRefresh: (...args: unknown[]) => mockRefresh(...args),
  };
});

const { AuthProvider, useAuth } = await import("@/auth/AuthContext");

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-uuid-abc",
    name: "Alice",
    phone: "0900000001",
    role: "patient",
    status: "active",
    created_at: "2025-06-15T10:30:00Z",
    ...overrides,
  };
}

function Probe() {
  const { phase, user } = useAuth();
  return <div data-testid="phase">{phase + (user ? `:${user.id}` : "")}</div>;
}

function renderProvider() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  mockMe.mockReset();
  mockRefresh.mockReset();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe("AuthContext Remember-me bootstrap", () => {
  it("restores the session via silent refresh when remembered (no cached token)", async () => {
    window.localStorage.setItem("pharmy.remember", "1");
    mockRefresh.mockResolvedValue("fresh-access-token");
    mockMe.mockResolvedValue(makeUser());
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("phase")).toHaveTextContent("authed:user-uuid-abc"),
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // (The mocked refresh bypasses the real tokenStore write; the store
    // write path is covered by the production code + client tests.)
  });

  it("stays anonymous without any refresh when nothing was remembered", async () => {
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("phase")).toHaveTextContent("anonymous"),
    );
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockMe).not.toHaveBeenCalled();
  });

  it("stays anonymous and clears the stale hint when refresh fails", async () => {
    window.localStorage.setItem("pharmy.remember", "1");
    mockRefresh.mockResolvedValue(null);
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("phase")).toHaveTextContent("anonymous"),
    );
    expect(window.localStorage.getItem("pharmy.remember")).toBeNull();
  });

  it("prefers the cached access token and skips refresh", async () => {
    window.sessionStorage.setItem("pharmy.token", "cached-token");
    window.localStorage.setItem("pharmy.remember", "1");
    mockMe.mockResolvedValue(makeUser());
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("phase")).toHaveTextContent("authed:user-uuid-abc"),
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
