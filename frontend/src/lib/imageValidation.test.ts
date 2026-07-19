import { describe, it, expect } from "vitest";

import {
  validateImageFile,
  fileExtension,
  MAX_IMAGE_BYTES,
  ALLOWED_IMAGE_TYPES,
} from "@/lib/imageValidation";

function file(opts: { name?: string; type?: string; size?: number }): File {
  const name = opts.name ?? "rx.jpg";
  const type = opts.type ?? "image/jpeg";
  const size = opts.size ?? 1024;
  // Blob lets us synthesize a File with an arbitrary size for size checks.
  const blob = new Blob([new Uint8Array(size)], { type });
  return new File([blob], name, { type });
}

describe("validateImageFile", () => {
  it("rejects a missing file", () => {
    expect(validateImageFile(null).ok).toBe(false);
    expect(validateImageFile(null).error).toBe("missing");
    expect(validateImageFile(undefined).ok).toBe(false);
  });

  it("accepts a valid JPG within size", () => {
    const result = validateImageFile(file({ name: "rx.jpg", type: "image/jpeg" }));
    expect(result.ok).toBe(true);
  });

  it("accepts PNG and WEBP", () => {
    expect(validateImageFile(file({ name: "a.png", type: "image/png" })).ok).toBe(true);
    expect(validateImageFile(file({ name: "a.webp", type: "image/webp" })).ok).toBe(true);
  });

  it("accepts JFIF and HEIC/HEIF", () => {
    expect(validateImageFile(file({ name: "a.jfif", type: "image/jpeg" })).ok).toBe(true);
    expect(validateImageFile(file({ name: "a.heic", type: "image/heic" })).ok).toBe(true);
    expect(validateImageFile(file({ name: "a.heif", type: "image/heif" })).ok).toBe(true);
  });

  it("rejects an unsupported content type (e.g. PDF)", () => {
    const result = validateImageFile(file({ name: "rx.pdf", type: "application/pdf" }));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("wrongType");
  });

  it("rejects a renamed executable (good type, bad extension)", () => {
    const result = validateImageFile(file({ name: "evil.exe", type: "image/jpeg" }));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("wrongExtension");
  });

  it("rejects files over the 10MB cap", () => {
    const result = validateImageFile(
      file({ name: "big.jpg", type: "image/jpeg", size: MAX_IMAGE_BYTES + 1 }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toBe("tooLarge");
  });

  it("accepts a file exactly at the size cap", () => {
    const result = validateImageFile(
      file({ name: "cap.jpg", type: "image/jpeg", size: MAX_IMAGE_BYTES }),
    );
    expect(result.ok).toBe(true);
  });

  it("exposes the allowed types constant", () => {
    expect(ALLOWED_IMAGE_TYPES).toContain("image/jpeg");
    expect(ALLOWED_IMAGE_TYPES).toContain("image/png");
    expect(ALLOWED_IMAGE_TYPES).toContain("image/webp");
    expect(ALLOWED_IMAGE_TYPES).toContain("image/heic");
    expect(ALLOWED_IMAGE_TYPES).toContain("image/heif");
  });
});

describe("fileExtension", () => {
  it("lowercases and strips the dot", () => {
    expect(fileExtension({ name: "A.JPG" })).toBe("jpg");
    expect(fileExtension({ name: "b.PnG" })).toBe("png");
    expect(fileExtension({ name: "noext" })).toBe("");
    expect(fileExtension({})).toBe("");
  });
});
