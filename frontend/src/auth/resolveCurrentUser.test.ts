/**
 * resolveCurrentUser tests.
 *
 * Mocks authApi.me() to return controlled responses and asserts the
 * ResolveResult matches each scenario.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { AxiosError } from "axios";
import type { User } from "@/types/domain";

const mockMe = vi.fn();

vi.mock("@/api", () => ({
  authApi: {
    me: mockMe,
  },
}));

// Import AFTER the mock so the mock is in place.
const { resolveCurrentUser } = await import("@/auth/resolveCurrentUser");

const FAKE_TOKEN = "test-token-123";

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

beforeEach(() => {
  mockMe.mockReset();
});

describe("resolveCurrentUser", () => {
  it("returns the user with real created_at from /auth/me", async () => {
    const serverUser = makeUser({ created_at: "2025-06-15T10:30:00Z" });
    mockMe.mockResolvedValue(serverUser);

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.created_at).toBe("2025-06-15T10:30:00Z");
      expect(result.user.id).toBe("user-uuid-abc");
      expect(result.user.role).toBe("patient");
      expect(result.user.token).toBe(FAKE_TOKEN);
    }
  });

  it("returns the user with id/name/phone/role/status from the server", async () => {
    const serverUser = makeUser({
      id: "real-uuid-42",
      name: "Bob",
      phone: "0900000002",
      role: "pharmacist",
      status: "approved",
    });
    mockMe.mockResolvedValue(serverUser);

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.id).toBe("real-uuid-42");
      expect(result.user.name).toBe("Bob");
      expect(result.user.phone).toBe("0900000002");
      expect(result.user.role).toBe("pharmacist");
      expect(result.user.status).toBe("approved");
    }
  });

  it("returns expired reason on 401", async () => {
    mockMe.mockRejectedValue(
      new AxiosError("Unauthorized", undefined, undefined, undefined, {
        status: 401,
        data: { detail: "Unauthorized" },
      } as any),
    );

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("expired");
  });

  it("returns suspended reason on 403 with suspended message", async () => {
    mockMe.mockRejectedValue(
      new AxiosError("Account suspended", undefined, undefined, undefined, {
        status: 403,
        data: { detail: "Account suspended" },
      } as any),
    );

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("suspended");
  });

  it("returns not-approved reason on 403 with approved message", async () => {
    mockMe.mockRejectedValue(
      new AxiosError("Pharmacist account not approved", undefined, undefined, undefined, {
        status: 403,
        data: { detail: "Pharmacist account not approved." },
      } as any),
    );

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.role).toBe("pharmacist");
      expect(result.user.status).toBe("pending");
    }
  });

  it("returns unknown reason on 5xx", async () => {
    mockMe.mockRejectedValue(
      new AxiosError("Server error", undefined, undefined, undefined, {
        status: 500,
        data: { detail: "Internal server error" },
      } as any),
    );

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unknown");
  });

  it("returns unknown on network error (no status)", async () => {
    mockMe.mockRejectedValue(new AxiosError("Network Error"));

    const result = await resolveCurrentUser(FAKE_TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unknown");
  });

  it("passes Authorization header via config", async () => {
    mockMe.mockResolvedValue(makeUser());

    await resolveCurrentUser(FAKE_TOKEN);

    expect(mockMe).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Bearer ${FAKE_TOKEN}`,
        }),
      }),
    );
  });

  it("passes _silent flag in config", async () => {
    mockMe.mockResolvedValue(makeUser());

    await resolveCurrentUser(FAKE_TOKEN);

    const config = mockMe.mock.calls[0][0];
    expect(config._silent).toBe(true);
  });
});
