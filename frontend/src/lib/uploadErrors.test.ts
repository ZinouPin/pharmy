import { describe, it, expect } from "vitest";

import { HttpError } from "@/api/client";
import { mapUploadError } from "@/lib/uploadErrors";

describe("mapUploadError", () => {
  it("returns null for client-side cancellation (not network)", () => {
    const cancelled = new HttpError("Upload cancelled.", { status: 0, isNetwork: false });
    expect(mapUploadError(cancelled)).toBeNull();
  });

  it("returns a network message when isNetwork and status 0", () => {
    const net = new HttpError("Network Error", { status: 0, isNetwork: true });
    const msg = mapUploadError(net);
    expect(msg?.title).toMatch(/reach the server/i);
  });

  it("maps 400 (bad upload) to a type/size hint", () => {
    const msg = mapUploadError(new HttpError("bad", { status: 400 }));
    expect(msg?.title).toMatch(/couldn't be uploaded/i);
  });

  it("maps 409 (too many active) specifically", () => {
    const msg = mapUploadError(new HttpError("too many", { status: 409 }));
    expect(msg?.title).toMatch(/too many active/i);
  });

  it("maps 413 (too large)", () => {
    const msg = mapUploadError(new HttpError("big", { status: 413 }));
    expect(msg?.title).toMatch(/too large/i);
  });

  it("maps 415 (wrong type)", () => {
    const msg = mapUploadError(new HttpError("type", { status: 415 }));
    expect(msg?.title).toMatch(/unsupported image type/i);
  });

  it("maps 429 (rate limit)", () => {
    const msg = mapUploadError(new HttpError("slow down", { status: 429 }));
    expect(msg?.title).toMatch(/a lot of requests/i);
  });

  it("maps 507 (low storage)", () => {
    const msg = mapUploadError(new HttpError("low disk", { status: 507 }));
    expect(msg?.title).toMatch(/low on storage/i);
  });

  it("maps generic 5xx to a server error", () => {
    const msg = mapUploadError(new HttpError("boom", { status: 500 }));
    expect(msg?.title).toMatch(/our side/i);
  });

  it("maps 403 with the backend detail in the body", () => {
    const msg = mapUploadError(new HttpError("Account suspended", { status: 403 }));
    expect(msg?.body).toBe("Account suspended");
  });

  it("falls back to the raw message for unknown non-HttpError", () => {
    const msg = mapUploadError(new Error("weird"));
    expect(msg?.title).toMatch(/couldn't post/i);
  });
});
