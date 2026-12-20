/**
 * Global test setup (F3.15).
 *
 * Wired as a vitest setupFiles entry. Provides jest-dom matchers and the small
 * set of browser globals that jsdom doesn't implement but our components rely
 * on (URL.createObjectURL/revokeObjectURL, IntersectionObserver, ResizeObserver,
 * matchMedia, crypto.randomUUID).
 */
import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// Unmount React trees between tests so the DOM stays clean.
afterEach(() => {
  cleanup();
});

/* ----------------------------- Object URL stubs ----------------------------- */
// Track created/revoked URLs so tests can assert revocation behaviour.
const objectUrls = new Set<string>();
let objectUrlCounter = 0;

URL.createObjectURL = vi.fn((obj: Blob | MediaSource): string => {
  objectUrlCounter += 1;
  const url = `blob:fake/${objectUrlCounter}/${"size" in obj ? obj.size : "media"}`;
  objectUrls.add(url);
  return url;
});

URL.revokeObjectURL = vi.fn((url: string): void => {
  objectUrls.delete(url);
});

/** Test helper: read the set of object URLs still alive (not revoked). */
export function __liveObjectUrls(): Set<string> {
  return new Set(objectUrls);
}

/* ------------------------------- crypto stub ------------------------------- */
// jsdom lacks crypto.randomUUID (used by the axios request-id interceptor).
if (typeof crypto !== "undefined" && !("randomUUID" in crypto)) {
  Object.defineProperty(crypto, "randomUUID", {
    value: (): string =>
      "00000000-4000-8000-000000000000".replace(/0/g, () =>
        Math.floor(Math.random() * 16).toString(16),
      ),
    configurable: true,
  });
}

/* --------------------------- IntersectionObserver --------------------------- */
class MockIntersectionObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  takeRecords = vi.fn((): never[] => []);
  root = null;
  rootMargin = "";
  thresholds: number[] = [];
}
// Global override for jsdom (which ships no IntersectionObserver).
// The cast is required: MockIntersectionObserver uses Mock instances that
// aren't structurally identical to the DOM lib's IntersectionObserver.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;

/* ------------------------------- ResizeObserver ----------------------------- */
// jsdom ships no ResizeObserver; cmdk (the Command palette) relies on it to
// measure the list viewport. Mock it with no-op observers for unit tests.
class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

/* ------------------------------- matchMedia -------------------------------- */
if (!window.matchMedia) {
  // Minimal stub for components that read prefers-reduced-motion etc.
  // The eslint-disable is intentional: the object literal is a deliberately
  // partial MediaQueryList substitute sufficient for our components.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

/* ----------------------------------- misc ---------------------------------- */
// jsdom doesn't implement scrollTo; components that scroll into view shouldn't throw.
if (typeof window.scrollTo !== "function") {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  window.scrollTo = (() => {}) as unknown as typeof window.scrollTo;
}

// jsdom doesn't implement Element.scrollIntoView; cmdk calls it to keep the
// active command item in view. No-op it so tests don't throw.
if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = () => {};
}

/* --------------------------- Pointer-capture stubs -------------------------- */
// jsdom doesn't implement the pointer-capture API used by the redaction
// editor's drag gesture. No-op it so unit tests don't throw. See AGENTS.md
// ("test/setup.ts polyfills — ResizeObserver, scrollIntoView, pointer capture").
if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as {
    setPointerCapture?: (pointerId: number) => void;
    releasePointerCapture?: (pointerId: number) => void;
    hasPointerCapture?: (pointerId: number) => boolean;
  };
  if (typeof proto.setPointerCapture !== "function") {
    proto.setPointerCapture = () => {};
  }
  if (typeof proto.releasePointerCapture !== "function") {
    proto.releasePointerCapture = () => {};
  }
  if (typeof proto.hasPointerCapture !== "function") {
    proto.hasPointerCapture = () => false;
  }
}

/* --------------------- getBoundingClientRect default --------------------- */
// jsdom's default getBoundingClientRect returns all-zero dimensions, which
// makes the redaction editor's viewport math (cw/ch) collapse to 0. The
// RedactionEditor tests document a 1000×800 default viewport; install it
// here so individual tests don't have to. Individual tests (e.g. the
// letterbox-mapping test) can still override per-element via vi.spyOn.
if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as {
    getBoundingClientRect?: () => DOMRect;
  };
  if (typeof proto.getBoundingClientRect === "function" && !(proto as { __viewportStubbed?: boolean }).__viewportStubbed) {
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: Element): DOMRect {
      // Use the original when an element has been laid out (jsdom sets
      // non-zero width/height when the element has children in the
      // render tree). Fall back to the 1000×800 test viewport otherwise.
      const rect = original.call(this);
      if (rect.width > 0 || rect.height > 0) return rect;
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 1000,
        bottom: 800,
        width: 1000,
        height: 800,
        toJSON() {
          return {};
        },
      } as DOMRect;
    };
    (proto as { __viewportStubbed?: boolean }).__viewportStubbed = true;
  }
}

/* --------------------------- ReadableStream polyfill ------------------------ */
// jsdom doesn't implement ReadableStream. The F7 SSE client uses it to parse
// the notification stream; tests construct a Response whose body is a
// ReadableStream. Import from `node:stream/web` and `node:util` (Node 16+)
// and assign to globalThis so the bare identifiers resolve in the test
// file's scope.
import { ReadableStream as NodeReadableStream } from "node:stream/web";
import { TextEncoder as NodeTextEncoder, TextDecoder as NodeTextDecoder } from "node:util";

interface GlobalPolyfill {
  ReadableStream?: unknown;
  TextEncoder?: unknown;
  TextDecoder?: unknown;
}
const target = globalThis as unknown as GlobalPolyfill;
if (typeof target.ReadableStream !== "function") {
  Object.defineProperty(globalThis, "ReadableStream", {
    value: NodeReadableStream,
    configurable: true,
    writable: true,
  });
}
if (typeof target.TextEncoder !== "function") {
  Object.defineProperty(globalThis, "TextEncoder", {
    value: NodeTextEncoder,
    configurable: true,
    writable: true,
  });
}
if (typeof target.TextDecoder !== "function") {
  Object.defineProperty(globalThis, "TextDecoder", {
    value: NodeTextDecoder,
    configurable: true,
    writable: true,
  });
}
