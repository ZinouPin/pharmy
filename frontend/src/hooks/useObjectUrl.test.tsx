import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useObjectUrl } from "@/hooks/useObjectUrl";

/**
 * useObjectUrl tests.
 *
 * Mocks `@/api/media.fetchBlobUrl` to control the fetch outcome. The hook
 * itself never talks to axios — it only calls our test-controllable
 * `fetchBlobUrl`. `URL.createObjectURL` / `revokeObjectURL` are no-op-mocked
 * in test/setup.ts and the test asserts on call counts.
 */
vi.mock("@/api/media", () => ({
  fetchBlobUrl: vi.fn(),
}));

import { fetchBlobUrl } from "@/api/media";

const mockedFetch = vi.mocked(fetchBlobUrl);

function fakeUrl(name: string): string {
  return `blob:fake/${name}`;
}

describe("useObjectUrl", () => {
  beforeEach(() => {
    mockedFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts in loading state when a path is given", () => {
    mockedFetch.mockResolvedValue(fakeUrl("a"));
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    expect(result.current.loading).toBe(true);
    expect(result.current.url).toBeNull();
    expect(result.current.error).toBeNull();
    expect(typeof result.current.retry).toBe("function");
  });

  it("resolves the url on a successful fetch", async () => {
    mockedFetch.mockResolvedValue(fakeUrl("a"));
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.url).toBe(fakeUrl("a")));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("null path -> idle state, no fetch", () => {
    const { result } = renderHook(() => useObjectUrl(null));
    expect(result.current.loading).toBe(false);
    expect(result.current.url).toBeNull();
    expect(result.current.error).toBeNull();
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it("classifies a server 500 as kind='network' with the status", async () => {
    // 5xx is treated as a "network"-class failure from the user's
    // perspective: there's no body to show, the user can't fix it, the
    // path forward is "retry". The classifier still preserves the status
    // for diagnostics.
    const { HttpError } = await import("@/api/client");
    mockedFetch.mockRejectedValue(
      new HttpError("Server error", { status: 500 }),
    );
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("network");
    expect(result.current.error?.httpStatus).toBe(500);
  });

  it("classifies a 4xx client error as kind='http'", async () => {
    const { HttpError } = await import("@/api/client");
    mockedFetch.mockRejectedValue(
      new HttpError("Not found", { status: 404 }),
    );
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("http");
    expect(result.current.error?.httpStatus).toBe(404);
  });

  it("classifies a status-0 network failure as kind='network'", async () => {
    const { HttpError } = await import("@/api/client");
    mockedFetch.mockRejectedValue(
      new HttpError("Network Error", { status: 0, isNetwork: true }),
    );
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("network");
  });

  it("classifies a status-0 cancel/abort as kind='timeout'", async () => {
    // axios-aborted / timeout surfaces as status 0 with a message that
    // contains 'timeout' (or 'canceled'/'aborted'). The hook should
    // classify this as a timeout so the UI can show the friendly copy.
    const { HttpError } = await import("@/api/client");
    mockedFetch.mockRejectedValue(
      new HttpError("Request timeout exceeded", { status: 0, isNetwork: true }),
    );
    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.kind).toBe("timeout");
  });

  it("retry() re-triggers the fetch with the same path after an error", async () => {
    const { HttpError } = await import("@/api/client");
    // First call: failure. Second call (retry): success.
    mockedFetch
      .mockRejectedValueOnce(new HttpError("Server error", { status: 500 }))
      .mockResolvedValueOnce(fakeUrl("retry-ok"));

    const { result } = renderHook(() => useObjectUrl("/requests/abc/image"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.url).toBeNull();
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.retry();
    });

    await waitFor(() => expect(result.current.url).toBe(fakeUrl("retry-ok")));
    expect(result.current.error).toBeNull();
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(mockedFetch).toHaveBeenNthCalledWith(2, "/requests/abc/image");
  });

  it("revokes the previous object URL when the path changes", async () => {
    mockedFetch.mockResolvedValueOnce(fakeUrl("first"));
    mockedFetch.mockResolvedValueOnce(fakeUrl("second"));

    const { result, rerender } = renderHook(
      ({ path }) => useObjectUrl(path),
      { initialProps: { path: "/requests/a/image" } },
    );
    await waitFor(() => expect(result.current.url).toBe(fakeUrl("first")));

    rerender({ path: "/requests/b/image" });
    await waitFor(() => expect(result.current.url).toBe(fakeUrl("second")));

    // The first url was revoked when the effect re-ran for the new path.
    // (test/setup.ts no-op-mocks URL.revokeObjectURL so we can assert on
    // calls; the fake counter is real so different blob:fake/<n>/... ids
    // prove the calls happened.)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(fakeUrl("first"));
  });
});
