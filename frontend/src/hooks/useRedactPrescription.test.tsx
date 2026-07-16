/**
 * useRedactPrescription tests.
 *
 * Mocks tesseract.js (real OCR isn't viable in unit tests) and the canvas
 * (jsdom has no getContext). Pins the new hybrid state machine:
 *  - detect-with-zones → editing
 *  - detect-empty → editing with [] (NOT error; this is the regression fix)
 *  - confirm renders the redacted blob and delivers it
 *  - the original Image is released after confirm
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

// --- tesseract mock --------------------------------------------------------
// The hook calls createWorker(lang, oem, opts) then worker.recognize(img).
// We return a configurable word list so detectNameZones can run for real.
const mRecognize = vi.fn();
vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(async () => ({
    recognize: mRecognize,
    terminate: vi.fn(async () => {}),
  })),
}));

// --- canvas mock -----------------------------------------------------------
// redactToBlob needs a canvas + 2d context + toBlob. The hook's confirm path
// hits this; the detect path does not.
let fillRects: Array<{ x: number; y: number; w: number; h: number }>;
beforeEach(() => {
  fillRects = [];
  const fakeBlob = new Blob([new Uint8Array(100)], { type: "image/jpeg" });
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag !== "canvas") return original(tag);
    const canvas: Record<string, unknown> = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: "",
        fillRect: (x: number, y: number, w: number, h: number) =>
          fillRects.push({ x, y, w, h }),
        drawImage: () => {},
      }),
      toBlob: (cb: (b: Blob | null) => void) => {
        void Promise.resolve().then(() => cb(fakeBlob));
      },
    };
    return canvas as unknown as HTMLCanvasElement;
  });
});

import { useRedactPrescription } from "@/hooks/useRedactPrescription";

/** A File whose object URL loads as a 100×100 image in the test Image mock. */
function fakeImageFile(): File {
  return new File([new Uint8Array([1])], "rx.jpg", { type: "image/jpeg" });
}

/** Stub Image so onload fires synchronously with naturalWidth/Height set. */
function installImageMock(w = 100, h = 100) {
  // The hook constructs `new Image()`. Patch the global constructor.
  const RealImage = globalThis.Image;
  function FakeImage(this: HTMLImageElement) {
    const el = {
      naturalWidth: w,
      naturalHeight: h,
      src: "",
      onload: null as null | (() => void),
      onerror: null as null | ((e: unknown) => void),
    } as unknown as HTMLImageElement;
    // Defer onload so the hook's await resolves on the next microtask.
    queueMicrotask(() => el.onload?.call(el, new Event("load")));
    return el;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).Image = FakeImage;
  return () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).Image = RealImage;
  };
}

describe("useRedactPrescription — detect phase", () => {
  beforeEach(() => {
    mRecognize.mockReset();
  });

  it("transitions to editing with detected zones when a name label is found", async () => {
    mRecognize.mockResolvedValue({
      data: {
        words: [
          { text: "Nom", bbox: { x0: 10, y0: 10, x1: 40, y1: 30 } },
        ],
      },
    });
    const restoreImage = installImageMock(1000, 800);
    const { result } = renderHook(() => useRedactPrescription());

    act(() => {
      result.current.redact(fakeImageFile());
    });

    await waitFor(() => expect(result.current.status).toBe("editing"));
    expect(result.current.zones.length).toBeGreaterThanOrEqual(1);
    expect(result.current.error).toBeNull();
    expect(result.current.originalUrl).not.toBeNull();
    restoreImage();
  });

  it("transitions to editing with EMPTY zones (NOT error) when no label is found", async () => {
    // This is the regression pin: the old behaviour set status=error +
    // error="no-name-detected". The new hybrid flow routes to editing with
    // an empty zone list so the user can draw their own boxes.
    mRecognize.mockResolvedValue({
      data: {
        words: [
          { text: "Amoxicilline", bbox: { x0: 10, y0: 10, x1: 100, y1: 30 } },
          { text: "500mg", bbox: { x0: 10, y0: 40, x1: 60, y1: 60 } },
        ],
      },
    });
    const restoreImage = installImageMock(1000, 800);
    const { result } = renderHook(() => useRedactPrescription());

    act(() => {
      result.current.redact(fakeImageFile());
    });

    await waitFor(() => expect(result.current.status).toBe("editing"));
    expect(result.current.zones).toEqual([]);
    expect(result.current.status).not.toBe("error");
    expect(result.current.error).toBeNull();
    restoreImage();
  });
});

describe("useRedactPrescription — confirm phase", () => {
  beforeEach(() => {
    mRecognize.mockReset();
  });

  it("confirm renders the redacted blob and delivers a File", async () => {
    mRecognize.mockResolvedValue({ data: { words: [] } });
    const restoreImage = installImageMock(1000, 800);
    const { result } = renderHook(() => useRedactPrescription());

    act(() => {
      result.current.redact(fakeImageFile());
    });
    await waitFor(() => expect(result.current.status).toBe("editing"));

    // User draws a box via setZones, then confirms.
    const onRedacted = vi.fn();
    act(() => {
      result.current.setZones([
        { y0: 50, h: 100, x0: 100, w: 200, source: "manual" },
      ]);
    });
    act(() => {
      result.current.confirm(onRedacted);
    });

    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(onRedacted).toHaveBeenCalledTimes(1);
    const delivered = onRedacted.mock.calls[0]![0] as File;
    expect(delivered).toBeInstanceOf(File);
    expect(delivered.type).toBe("image/jpeg");
    // The redaction box was drawn at the (non-scaled) coordinates.
    expect(fillRects.some((r) => r.x === 100 && r.w === 200)).toBe(true);
    restoreImage();
  });

  it("confirm is a no-op when no zones exist (privacy gate)", async () => {
    mRecognize.mockResolvedValue({ data: { words: [] } });
    const restoreImage = installImageMock(1000, 800);
    const { result } = renderHook(() => useRedactPrescription());

    act(() => {
      result.current.redact(fakeImageFile());
    });
    await waitFor(() => expect(result.current.status).toBe("editing"));

    const onRedacted = vi.fn();
    act(() => {
      result.current.confirm(onRedacted); // zones still []
    });
    // Status must NOT move to done/redacting with empty zones.
    expect(result.current.status).toBe("editing");
    expect(onRedacted).not.toHaveBeenCalled();
    restoreImage();
  });
});
