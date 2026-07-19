/**
 * RedactionEditor tests.
 *
 * Pins the privacy gate and the core add/delete/confirm interactions. The
 * pointer-draw gesture is simulated with `fireEvent.pointerDown/Move/Up`
 * against the overlay surface; jsdom's getBoundingClientRect is stubbed in
 * test setup to a 1000×800 viewport so the editor's coord math is
 * deterministic.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

import { RedactionEditor } from "@/components/patient/RedactionEditor";
import { I18nProvider } from "@/i18n";
import type { RedactionZone } from "@/lib/prescriptionRedaction";

const IMG_W = 1000;
const IMG_H = 800;
const FAKE_URL = "blob:fake/original";

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

function renderEditor(
  zones: RedactionZone[],
  overrides: Partial<React.ComponentProps<typeof RedactionEditor>> = {},
) {
  const onChange = vi.fn(overrides.onChange);
  const onConfirm = vi.fn(overrides.onConfirm);
  const onRetake = vi.fn(overrides.onRetake);
  const utils = renderWithI18n(
    <RedactionEditor
      imageUrl={FAKE_URL}
      imgW={IMG_W}
      imgH={IMG_H}
      zones={zones}
      onChange={onChange}
      onConfirm={onConfirm}
      onRetake={onRetake}
      {...overrides}
    />,
  );
  return { ...utils, onChange, onConfirm, onRetake };
}

/** Find the overlay surface (the div that owns the onPointerDown draw handler). */
function findOverlay(): HTMLElement {
  // The overlay is the container with the original <img>. We locate it via
  // the image's parent — the img is a direct child of the pointer surface.
  const img = screen.getByAltText(/original prescription/i);
  return img.parentElement as HTMLElement;
}

/**
 * Dispatch a pointer event with clientX/clientY/pointerId set.
 *
 * RTL's `fireEvent.pointerDown` in this jsdom version falls back to a bare
 * MouseEvent that drops clientX/pointerId (jsdom has no PointerEvent
 * constructor), so we build the event ourselves with the init dict and
 * dispatch it directly. Works for both mouse and pointer handlers since
 * React listens for pointer events on the root in the capture/bubble phase.
 */
function dispatchPointer(
  el: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  x: number,
  y: number,
) {
  // PointerEvent isn't defined in jsdom; MouseEvent carries the same
  // clientX/clientY fields the editor reads via toImageCoords.
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  // pointerId is read by setPointerCapture (stubbed to no-op) — set it on
  // the instance so any reads resolve to a stable value.
  Object.defineProperty(event, "pointerId", { value: 1 });
  el.dispatchEvent(event);
}

describe("RedactionEditor — privacy gate", () => {
  beforeEach(() => {
    // Reset the getBoundingClientRect spy so the editor sees the default
    // 1000×800 viewport from test setup.
    vi.clearAllMocks();
  });

  it("disables Upload when no zones exist (empty manual mode)", () => {
    renderEditor([]);
    // The Upload button is the primary action; its label is "Upload redacted".
    const upload = screen.getByRole("button", { name: /upload redacted/i });
    expect(upload).toBeDisabled();
  });

  it("shows the manual-mode banner when no zones exist", () => {
    renderEditor([]);
    expect(
      screen.getByText(/your prescription may be deleted or exposed/i),
    ).toBeInTheDocument();
  });

  it("shows the review banner when zones exist", () => {
    renderEditor([{ y0: 10, h: 20, x0: 5, w: 50, source: "FR:Nom" }]);
    expect(
      screen.getByText(/we auto-detected the name fields/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/we couldn't find a name field/i)).toBeNull();
  });
});

describe("RedactionEditor — drawing a new zone", () => {
  it("adds a zone when dragging starts on the IMAGE (not the empty surface)", () => {
    // Regression: a click on the photo sets e.target = <img> (a child of the
    // container). A previous `e.target !== e.currentTarget` guard aborted
    // the draw in that case, so dragging on the photo did nothing. This test
    // dispatches pointerdown on the <img> to pin that the draw starts even
    // when the target is the image element.
    const { onChange } = renderEditor([]);
    const img = screen.getByAltText(/original prescription/i);
    dispatchPointer(img, "pointerdown", 100, 100);
    dispatchPointer(img, "pointermove", 300, 300);
    dispatchPointer(img, "pointerup", 300, 300);

    expect(onChange).toHaveBeenCalledTimes(1);
    const added = onChange.mock.calls[0]![0] as RedactionZone[];
    expect(added).toHaveLength(1);
    expect(added[0]!.x0).toBe(100);
    expect(added[0]!.y0).toBe(100);
    expect(added[0]!.w).toBe(200);
    expect(added[0]!.h).toBe(200);
  });

  it("adds a zone on pointer drag from the empty surface", () => {
    const { onChange } = renderEditor([]);

    const overlay = findOverlay();
    // Drag from (100,100) to (300,300) on the 1000×800 viewport → in image
    // space that's (100,100)→(300,300), a 200×200 box.
    dispatchPointer(overlay, "pointerdown", 100, 100);
    dispatchPointer(overlay, "pointermove", 300, 300);
    dispatchPointer(overlay, "pointerup", 300, 300);

    expect(onChange).toHaveBeenCalledTimes(1);
    const added = onChange.mock.calls[0]![0] as RedactionZone[];
    expect(added).toHaveLength(1);
    expect(added[0]!.x0).toBe(100);
    expect(added[0]!.y0).toBe(100);
    expect(added[0]!.w).toBe(200);
    expect(added[0]!.h).toBe(200);
  });

  it("discards a drag smaller than the minimum size", () => {
    const { onChange } = renderEditor([]);
    const overlay = findOverlay();
    // A 3px drag — well under MIN_ZONE_PX (12).
    dispatchPointer(overlay, "pointerdown", 50, 50);
    dispatchPointer(overlay, "pointermove", 53, 53);
    dispatchPointer(overlay, "pointerup", 53, 53);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("RedactionEditor — letterbox mapping (the zoom/misalignment bug)", () => {
  // The image is 1000×800 but we force the container rect to 1000×500 (a
  // different aspect ratio). object-contain will letterbox: the visible image
  // is scaled to fit the width (scale = 1000/1000 = 1) but height-capped at
  // 500, so it renders 1000×800 scaled down... actually with scale = min(1,
  // 500/800=0.625) = 0.625 → visible image is 625×500, centered → offset
  // ox=(1000-625)/2=187.5, oy=0. A click at screen (187.5, 0) must map to
  // source (0,0); a click at (812.5, 500) → source (1000, 800).
  it("maps pointer coords through the letterbox offset (no cropping)", () => {
    const { onChange } = renderEditor([]);

    const overlay = findOverlay();
    // Force a letterboxed container rect: 1000 wide × 500 tall.
    vi.spyOn(overlay, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
      width: 1000,
      height: 500,
      toJSON() {
        return {};
      },
    });

    // Draw from screen (187.5, 0) [top-left of visible image] to (812.5, 500)
    // [bottom-right]. In source space that's (0,0)→(1000,800) — the full image.
    dispatchPointer(overlay, "pointerdown", 187.5, 0);
    dispatchPointer(overlay, "pointermove", 812.5, 500);
    dispatchPointer(overlay, "pointerup", 812.5, 500);

    expect(onChange).toHaveBeenCalledTimes(1);
    const added = onChange.mock.calls[0]![0] as RedactionZone[];
    expect(added).toHaveLength(1);
    // The drawn box must cover the full source image (0,0)→(1000,800),
    // proving the letterbox offset was applied. Without the fix, the box
    // would be (187.5,0)→(812.5,500) in source space — wrong + out of bounds.
    expect(added[0]!.x0).toBeCloseTo(0, 0);
    expect(added[0]!.y0).toBeCloseTo(0, 0);
    expect(added[0]!.w).toBeCloseTo(1000, 0);
    expect(added[0]!.h).toBeCloseTo(800, 0);
  });
});

describe("RedactionEditor — with zones present", () => {
  it("enables Upload when at least one zone exists", () => {
    renderEditor([{ y0: 10, h: 20, x0: 5, w: 50, source: "manual" }]);
    expect(
      screen.getByRole("button", { name: /upload redacted/i }),
    ).toBeEnabled();
  });

  it("Undo removes the last zone", () => {
    const { onChange } = renderEditor([
      { y0: 10, h: 20, x0: 5, w: 50, source: "manual" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /^undo$/i }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("Clear all empties the zone list", () => {
    const { onChange } = renderEditor([
      { y0: 10, h: 20, x0: 5, w: 50, source: "manual" },
      { y0: 100, h: 30, x0: 200, w: 60, source: "manual" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /clear all/i }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("the Retake button calls onRetake", () => {
    const { onRetake } = renderEditor([]);
    fireEvent.click(screen.getByRole("button", { name: /retake/i }));
    expect(onRetake).toHaveBeenCalledTimes(1);
  });

  it("Upload calls onConfirm", () => {
    const { onConfirm } = renderEditor([
      { y0: 10, h: 20, x0: 5, w: 50, source: "manual" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /upload redacted/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("renders an accessible box per zone", () => {
    renderEditor([
      { y0: 10, h: 20, x0: 5, w: 50, source: "manual" },
      { y0: 100, h: 30, x0: 200, w: 60, source: "manual" },
    ]);
    expect(screen.getAllByLabelText(/redaction area/i)).toHaveLength(2);
  });

  it("Delete key removes the focused zone", () => {
    const { onChange } = renderEditor([
      { y0: 10, h: 20, x0: 5, w: 50, source: "manual" },
      { y0: 100, h: 30, x0: 200, w: 60, source: "manual" },
    ]);
    const boxes = screen.getAllByLabelText(/redaction area/i);
    // Focus the first box, then press Delete. Both trigger state updates
    // (focus sets focusedIndex, Delete calls onChange), so wrap in act.
    act(() => {
      boxes[0]!.focus();
      fireEvent.keyDown(boxes[0]!, { key: "Delete" });
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    const remaining = onChange.mock.calls[0]![0] as RedactionZone[];
    expect(remaining).toHaveLength(1);
    // The first zone should be gone; the second remains.
    expect(remaining[0]!.y0).toBe(100);
  });
});
