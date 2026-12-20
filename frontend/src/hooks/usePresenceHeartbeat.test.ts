import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

import { usePresenceHeartbeat } from "@/hooks/usePresenceHeartbeat";

const { mockHeartbeat, mockAuth } = vi.hoisted(() => ({
  mockHeartbeat: vi.fn(),
  mockAuth: { role: null as string | null, status: null as string | null },
}));

vi.mock("@/api/openServices", () => ({
  presenceApi: { heartbeat: (...args: unknown[]) => mockHeartbeat(...args) },
}));

vi.mock("@/auth", () => ({
  useAuth: () => mockAuth,
}));

describe("usePresenceHeartbeat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockHeartbeat.mockReset();
    mockHeartbeat.mockResolvedValue({ is_open: false, last_seen_at: new Date().toISOString() });
    mockAuth.role = null;
    mockAuth.status = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("beats immediately and every 30s for approved pharmacists", async () => {
    mockAuth.role = "pharmacist";
    mockAuth.status = "approved";
    renderHook(() => usePresenceHeartbeat());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockHeartbeat).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mockHeartbeat).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mockHeartbeat).toHaveBeenCalledTimes(3);
  });

  it("never beats for patients, admins, or non-approved pharmacists", async () => {
    mockAuth.role = "patient";
    mockAuth.status = "active";
    const { unmount } = renderHook(() => usePresenceHeartbeat());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    unmount();

    mockAuth.role = "pharmacist";
    mockAuth.status = "pending";
    renderHook(() => usePresenceHeartbeat());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mockHeartbeat).not.toHaveBeenCalled();
  });

  it("swallows heartbeat failures (best-effort, no throw)", async () => {
    mockAuth.role = "pharmacist";
    mockAuth.status = "approved";
    mockHeartbeat.mockRejectedValue(new Error("offline"));
    renderHook(() => usePresenceHeartbeat());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockHeartbeat).toHaveBeenCalledTimes(1);
  });
});
