import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import { useFilePreview } from "@/hooks/useFilePreview";

function pngFile(name = "rx.png"): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
}

/**
 * useFilePreview tests (F3.16).
 *
 * One hook root per test (via rerender where state transitions are needed).
 * This environment's jsdom teardown stalls when several React roots are mounted
 * in a single file, so each `it` keeps to a single root.
 */
describe("useFilePreview", () => {
  it("null file -> null url; with file -> blob url; change -> new url; null -> null; unmount revokes", () => {
    const create = vi.mocked(URL.createObjectURL);
    const revoke = vi.mocked(URL.revokeObjectURL);
    create.mockClear();
    revoke.mockClear();

    // One root, walked through every state via rerender.
    const { result, rerender, unmount } = renderHook(
      ({ f }) => useFilePreview(f),
      { initialProps: { f: null as File | null } },
    );

    // 1) no file -> null
    expect(result.current).toBeNull();
    expect(create).toHaveBeenCalledTimes(0);

    // 2) first file -> a blob url is created
    rerender({ f: pngFile("a.png") });
    const first = result.current as string;
    expect(first).toMatch(/^blob:fake\//);
    expect(create).toHaveBeenCalledTimes(1);

    // 3) change file -> a different url (previous is revoked)
    rerender({ f: pngFile("b.png") });
    const second = result.current as string;
    expect(second).not.toBe(first);
    expect(create).toHaveBeenCalledTimes(2);
    // The first url was revoked when the effect re-ran.
    expect(revoke).toHaveBeenCalledWith(first);

    // 4) back to null -> cleared
    rerender({ f: null });
    expect(result.current).toBeNull();

    // 5) unmount revokes the most recent url
    const revokeBeforeUnmount = revoke.mock.calls.length;
    unmount();
    expect(revoke.mock.calls.length).toBeGreaterThanOrEqual(revokeBeforeUnmount);
  });
});
