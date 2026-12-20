import { describe, it, expect, vi, beforeEach } from "vitest";

import { uploadFile } from "@/api/upload";

const { mockRequest } = vi.hoisted(() => {
  const mockRequest = vi.fn().mockResolvedValue({ data: {} });
  return { mockRequest };
});

vi.mock("axios", () => {
  const mock = vi.fn(() => ({
    request: mockRequest,
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  }));
  mock.create = mock;
  return { default: mock };
});

describe("uploadFile timeout option", () => {
  beforeEach(() => {
    mockRequest.mockClear();
  });

  it("passes the timeout value to the axios request config", () => {
    const { promise } = uploadFile({
      url: "/test",
      fileField: "image",
      file: new File(["test"], "test.png", { type: "image/png" }),
      timeout: 180_000,
    });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 180_000 }),
    );
    promise.catch(() => {});
  });

  it("omits timeout from the axios request config when not specified", () => {
    const { promise } = uploadFile({
      url: "/test",
      fileField: "image",
      file: new File(["test"], "test.png", { type: "image/png" }),
    });
    const calls = mockRequest.mock.calls;
    const config = calls[0][0] as Record<string, unknown>;
    expect(config.timeout).toBeUndefined();
    promise.catch(() => {});
  });
});
