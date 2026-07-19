import { describe, it, expect, vi, beforeEach } from "vitest";
import axios from "axios";

// vi.hoisted() runs BEFORE vi.mock factories, so the shared state is initialized
// in time. The factory's closures can then safely reference these variables.
const {
  requestUseCallback,
  responseSuccessCallback,
  responseErrorCallback,
  mockPost,
  mockRequest,
} = vi.hoisted(() => {
  return {
    requestUseCallback: { current: null as any },
    responseSuccessCallback: { current: null as any },
    responseErrorCallback: { current: null as any },
    mockPost: vi.fn(),
    mockRequest: vi.fn(),
  };
});

vi.mock("axios", () => {
  class MockAxiosError extends Error {
    response: any;
    config: any;
    isAxiosError = true;
    constructor(message?: string, opts?: any) {
      super(message);
      this.response = opts?.response;
      this.config = opts?.config;
    }
  }

  const axiosMock = {
    create: (): any => ({
      interceptors: {
        request: {
          use: (cb: any) => {
            requestUseCallback.current = cb;
          },
        },
        response: {
          use: (ok: any, err: any) => {
            responseSuccessCallback.current = ok;
            responseErrorCallback.current = err;
          },
        },
      },
      post: mockPost,
      request: mockRequest,
    }),
    AxiosError: MockAxiosError,
    isAxiosError: (err: any) => err?.isAxiosError === true,
  };

  return {
    default: axiosMock,
    AxiosError: MockAxiosError,
    isAxiosError: (err: any) => err?.isAxiosError === true,
  };
});

import { configureHttp, HttpError, toHttpError } from "./client";
import { tokenStore } from "@/auth/tokenStore";

vi.mock("@/auth/tokenStore", () => ({
  tokenStore: {
    get: vi.fn(() => null),
    set: vi.fn(),
    clear: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAxiosError(
  status: number,
  url = "/api/some-endpoint",
  extra?: { config?: Record<string, any>; response?: Record<string, any> },
): any {
  return new (axios as any).AxiosError(
    status === 0 ? "Network Error" : "Request failed",
    {
      response: status
        ? { status, data: {}, headers: {}, ...extra?.response }
        : undefined,
      config: {
        url,
        headers: { set: vi.fn(), has: vi.fn(() => false) },
        ...extra?.config,
      },
    },
  );
}

function expectHttpError(result: any, expectedStatus: number): void {
  expect(result).toBeInstanceOf(HttpError);
  expect(result.status).toBe(expectedStatus);
}

// ---------------------------------------------------------------------------
// Request interceptor
// ---------------------------------------------------------------------------

describe("request interceptor", () => {
  it("adds auth header when tokenStore has a token", () => {
    vi.mocked(tokenStore.get).mockReturnValueOnce("test-token");
    const config = {
      headers: { set: vi.fn(), has: vi.fn(() => false) },
    } as any;
    requestUseCallback.current(config);
    expect(config.headers.set).toHaveBeenCalledWith(
      "Authorization",
      "Bearer test-token",
    );
  });

  it("does not override an existing auth header", () => {
    const config = {
      headers: {
        set: vi.fn(),
        has: vi.fn(() => true),
      },
    } as any;
    requestUseCallback.current(config);
    expect(config.headers.set).not.toHaveBeenCalledWith(
      "Authorization",
      expect.any(String),
    );
  });

  it("adds X-Request-ID when missing", () => {
    const config = {
      headers: { set: vi.fn(), has: vi.fn(() => false) },
    } as any;
    requestUseCallback.current(config);
    expect(config.headers.set).toHaveBeenCalledWith(
      "X-Request-ID",
      expect.any(String),
    );
  });
});

// ---------------------------------------------------------------------------
// Response interceptor
// ---------------------------------------------------------------------------

describe("response interceptor", () => {
  const onUnauthorized = vi.fn();
  const onForbidden = vi.fn();
  const onMaintenance = vi.fn();
  const onServerError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    configureHttp({ onUnauthorized, onForbidden, onMaintenance, onServerError });
  });

  it("passes through non-4xx/5xx responses unchanged", () => {
    const response = { data: "ok", status: 200 };
    expect(responseSuccessCallback.current(response)).toBe(response);
  });

  it("rejects 401 on auth refresh endpoint without refresh attempt", async () => {
    const error = makeAxiosError(401, "/auth/refresh");
    const result = await responseErrorCallback
      .current(error)
      .catch((e: any) => e);
    expectHttpError(result, 401);
    expect(mockPost).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("rejects 401 on auth login endpoint without refresh attempt", async () => {
    const error = makeAxiosError(401, "/auth/login");
    const result = await responseErrorCallback
      .current(error)
      .catch((e: any) => e);
    expectHttpError(result, 401);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("calls onUnauthorized and clears token on 401 with _retry flag (already retried)", async () => {
    const error = makeAxiosError(401, "/api/some-endpoint", {
      config: { _retry: true },
    });
    const result = await responseErrorCallback
      .current(error)
      .catch((e: any) => e);
    expectHttpError(result, 401);
    expect(tokenStore.clear).toHaveBeenCalled();
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("triggers silent refresh on 401 and retries original request on success", async () => {
    mockPost.mockResolvedValueOnce({
      data: { access_token: "new-token", token_type: "bearer" },
    });
    mockRequest.mockResolvedValueOnce({ data: "retried" });

    const error = makeAxiosError(401, "/api/some-endpoint");
    const result = await responseErrorCallback.current(error);

    expect(result).toEqual({ data: "retried" });
    expect(mockPost).toHaveBeenCalledWith(
      "/auth/refresh",
      {},
      expect.objectContaining({
        _silent: true,
        _noRefresh: true,
        withCredentials: true,
      }),
    );
    expect(tokenStore.set).toHaveBeenCalledWith("new-token");
    expect(mockRequest).toHaveBeenCalledOnce();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("calls onUnauthorized on 401 when refresh fails", async () => {
    mockPost.mockRejectedValueOnce(new Error("network error"));

    const error = makeAxiosError(401, "/api/some-endpoint");
    const result = await responseErrorCallback
      .current(error)
      .catch((e: any) => e);
    expectHttpError(result, 401);
    expect(tokenStore.clear).toHaveBeenCalled();
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("rejects 401 with _noRefresh flag without refresh attempt", async () => {
    const error = makeAxiosError(401, "/api/some-endpoint", {
      config: { _noRefresh: true },
    });
    const result = await responseErrorCallback
      .current(error)
      .catch((e: any) => e);
    expectHttpError(result, 401);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("calls onForbidden for 403 errors", async () => {
    const error = makeAxiosError(403);
    await responseErrorCallback.current(error).catch(() => {});
    expect(onForbidden).toHaveBeenCalledOnce();
  });

  it("does not call onForbidden for silent 403", async () => {
    const error = makeAxiosError(403, "/api/some-endpoint", {
      config: { _silent: true },
    });
    await responseErrorCallback.current(error).catch(() => {});
    expect(onForbidden).not.toHaveBeenCalled();
  });

  it("calls onMaintenance for 503 errors", async () => {
    const error = makeAxiosError(503);
    await responseErrorCallback.current(error).catch(() => {});
    expect(onMaintenance).toHaveBeenCalledOnce();
  });

  it("calls onServerError for 5xx errors", async () => {
    const error = makeAxiosError(500);
    await responseErrorCallback.current(error).catch(() => {});
    expect(onServerError).toHaveBeenCalledOnce();
  });

  it("calls onServerError for network errors (status 0)", async () => {
    const error = makeAxiosError(0);
    await responseErrorCallback.current(error).catch(() => {});
    expect(onServerError).toHaveBeenCalledOnce();
  });

  it("does not call onServerError for silent 5xx", async () => {
    const error = makeAxiosError(500, "/api/some-endpoint", {
      config: { _silent: true },
    });
    await responseErrorCallback.current(error).catch(() => {});
    expect(onServerError).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// toHttpError
// ---------------------------------------------------------------------------

describe("toHttpError", () => {
  it("passes through existing HttpError", () => {
    const h = new HttpError("msg", { status: 404 });
    expect(toHttpError(h)).toBe(h);
  });

  it("extracts status and details from AxiosError", () => {
    const ae = new (axios as any).AxiosError("Server error", {
      response: { status: 500, data: { detail: "Internal" }, headers: {} },
    });
    const result = toHttpError(ae);
    expect(result).toBeInstanceOf(HttpError);
    expect(result.status).toBe(500);
    expect(result.message).toBe("Internal");
  });

  it("returns network error for non-axios errors", () => {
    const result = toHttpError(new TypeError("boom"));
    expect(result.isNetwork).toBe(true);
    expect(result.status).toBe(0);
  });
});
