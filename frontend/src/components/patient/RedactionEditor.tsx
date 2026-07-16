/**
 * Interactive redaction editor.
 *
 * Replaces the old "auto-redact or block" flow. The user reviews the
 * auto-detected zones on top of the original photo and can add / move /
 * delete boxes before confirming. When auto-detection found nothing (a
 * prescription without NOM/PREnom labels), the same component renders with
 * an empty zone list and a "draw your own box" prompt — the privacy gate
 * is preserved because Upload stays disabled until ≥1 zone exists.
 *
 * Implementation notes:
 *  - The image is rendered in a container at a fixed display width; the
 *    zones are absolutely-positioned `<div>`s whose geometry is stored in
 *    SOURCE-image pixels (matching `RedactionZone`) and converted to
 *    percentages for display. This keeps the editor resolution-independent
 *    (works on any screen width, and the zones map 1:1 onto the final
 *    `redactToBlob` canvas without re-scaling math).
 *  - Pointer Events (`onPointerDown/Move/Up` + `setPointerCapture`) unify
 *    mouse and touch. A minimum drag size is enforced so a stray tap does
 *    not create a 1-px box.
 *  - Accessibility: each zone box is a focusable button with an aria-label
 *    and a Delete-to-remove keyboard affordance. The draw button is a real
 *    button. No fine-pointer dependency.
 *
 * Privacy: the original `imageUrl` is an in-memory object URL owned by the
 * parent hook (`useRedactPrescription`). This component never transmits it;
 * on confirm it hands the (geometry-only) zones back up and the parent
 * renders + uploads only the redacted canvas.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eraser, RefreshCw, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { clamp, type RedactionZone } from "@/lib/prescriptionRedaction";

/** Minimum width/height (in source-image px) for a drawn box to be kept. */
const MIN_ZONE_PX = 12;

export interface RedactionEditorProps {
  /** Object URL of the ORIGINAL image (rendered behind the overlay). */
  imageUrl: string;
  /** Source-image pixel width. */
  imgW: number;
  /** Source-image pixel height. */
  imgH: number;
  zones: RedactionZone[];
  /** Replace the editable zone list (add/move/delete). */
  onChange: (next: RedactionZone[]) => void;
  /** Render the final redacted blob and deliver it. */
  onConfirm: () => void;
  /** Discard the photo and return to the picker. */
  onRetake: () => void;
  /** True while the parent renders the final blob (status === "redacting"). */
  rendering?: boolean;
}

type Gesture =
  | { kind: "none" }
  | { kind: "draw"; startX: number; startY: number; curX: number; curY: number }
  | { kind: "move"; index: number; offsetX: number; offsetY: number }
  | {
      kind: "resize";
      index: number;
      // Which edges are being dragged (any combination).
      edgeLeft: boolean;
      edgeRight: boolean;
      edgeTop: boolean;
      edgeBottom: boolean;
    };

export function RedactionEditor({
  imageUrl,
  imgW,
  imgH,
  zones,
  onChange,
  onConfirm,
  onRetake,
  rendering = false,
}: RedactionEditorProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<Gesture>({ kind: "none" });
  // Draw-in-progress preview zone (source-image px), null until a draw starts.
  const [draft, setDraft] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  // Measured container size. Tracked via ResizeObserver so the letterbox math
  // (and therefore box placement) stays correct when the container resizes —
  // e.g. window resize, orientation change, or the image finishing its layout
  // pass after load. Without this, boxes drift after a resize because
  // getViewport() would read a stale rect and React wouldn't re-render.
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && (r.width !== boxSize.w || r.height !== boxSize.h)) {
        setBoxSize({ w: r.width, h: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [boxSize.w, boxSize.h]);

  const isEmpty = zones.length === 0;

  /**
   * Compute the letterbox transform: where the visible image actually sits
   * inside the container. The image uses `object-contain`, so when its aspect
   * ratio differs from the container's, the browser centers it and pads the
   * remaining space. Both the pointer→image mapping and the zone→CSS-%
   * mapping MUST account for that padding, otherwise drawn boxes drift off
   * the pixels they cover in the final redacted image.
   *
   * Returns `null` until the container has been laid out (first paint).
   */
  const getViewport = useCallback(():
    | { scale: number; ox: number; oy: number; cw: number; ch: number }
    | null => {
    const el = containerRef.current;
    if (!el || imgW === 0 || imgH === 0) return null;
    const rect = el.getBoundingClientRect();
    const cw = rect.width;
    const ch = rect.height;
    if (cw === 0 || ch === 0) return null;
    // object-contain: scale to fit the WHOLE image inside the container.
    const scale = Math.min(cw / imgW, ch / imgH);
    const dw = imgW * scale;
    const dh = imgH * scale;
    // The image is centered within the container.
    return {
      scale,
      ox: (cw - dw) / 2,
      oy: (ch - dh) / 2,
      cw,
      ch,
    };
    // boxSize is read indirectly (it triggers re-measure on resize); include
    // it in deps so consumers recompute when the container size changes.
  }, [imgW, imgH, boxSize]);

  /** Convert a pointer event's client coords to source-image px, accounting
   *  for the letterbox offset so a click on the visible image maps to the
   *  correct source pixel. */
  const toImageCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const el = containerRef.current;
      const vp = getViewport();
      if (!el || !vp) return null;
      // Defensive: reject non-finite inputs (e.g. jsdom tests that fire
      // pointer events without clientX). Without this, a NaN propagates
      // through the math and the size check at gesture end fails forever.
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
      const rect = el.getBoundingClientRect();
      // Position relative to the container, then subtract the letterbox
      // offset to get position relative to the visible image, then divide
      // by scale to land in source-image pixels.
      const rx = clientX - rect.left - vp.ox;
      const ry = clientY - rect.top - vp.oy;
      return {
        x: clamp(rx / vp.scale, 0, imgW),
        y: clamp(ry / vp.scale, 0, imgH),
      };
    },
    [getViewport, imgW, imgH],
  );

  // ---- drawing a new zone ----------------------------------------------
  const beginDraw = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Clicks on a zone box (or its resize handles / delete control) never
      // reach here: those handlers call e.stopPropagation() in their own
      // onPointerDown (beginMove / beginResize / the delete button). So any
      // pointerdown that bubbles to the container is on the empty surface or
      // the image itself — both should start a draw. Do NOT add a
      // `e.target !== e.currentTarget` guard: the <img> is a child of the
      // container, so a click on the photo would set e.target = <img> and
      // the guard would wrongly abort every draw.
      const pt = toImageCoords(e.clientX, e.clientY);
      if (!pt) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      gestureRef.current = {
        kind: "draw",
        startX: pt.x,
        startY: pt.y,
        curX: pt.x,
        curY: pt.y,
      };
      setDraft({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
    },
    [toImageCoords],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<Element>) => {
      const g = gestureRef.current;
      if (g.kind === "none") return;
      const pt = toImageCoords(e.clientX, e.clientY);
      if (!pt) return;

      if (g.kind === "draw") {
        gestureRef.current = { ...g, curX: pt.x, curY: pt.y };
        setDraft({
          x0: Math.min(g.startX, pt.x),
          y0: Math.min(g.startY, pt.y),
          x1: Math.max(g.startX, pt.x),
          y1: Math.max(g.startY, pt.y),
        });
        return;
      }

      if (g.kind === "move") {
        const pt0 = toImageCoords(
          e.clientX - (e.movementX || 0),
          e.clientY - (e.movementY || 0),
        );
        // Use delta from the pointer position directly: compute the new
        // top-left by offsetting. We stored offsetX/Y as pointer-minus-box at
        // gesture start, so new box origin = pointer - offset.
        const z = zones[g.index];
        if (!z) return;
        const nx = clamp(pt.x - g.offsetX, 0, imgW - (z.w ?? imgW));
        const ny = clamp(pt.y - g.offsetY, 0, imgH - z.h);
        const next = zones.slice();
        next[g.index] = { ...z, x0: nx, y0: ny };
        onChange(next);
        void pt0;
        return;
      }

      if (g.kind === "resize") {
        const z = zones[g.index];
        if (!z || z.x0 === undefined || z.w === undefined) return;
        let { x0, y0, w, h } = { x0: z.x0, y0: z.y0, w: z.w, h: z.h };
        if (g.edgeRight) {
          w = clamp(pt.x - x0, MIN_ZONE_PX, imgW - x0);
        }
        if (g.edgeBottom) {
          h = clamp(pt.y - y0, MIN_ZONE_PX, imgH - y0);
        }
        if (g.edgeLeft) {
          const newX0 = clamp(pt.x, 0, x0 + w - MIN_ZONE_PX);
          w = x0 + w - newX0;
          x0 = newX0;
        }
        if (g.edgeTop) {
          const newY0 = clamp(pt.y, 0, y0 + h - MIN_ZONE_PX);
          h = y0 + h - newY0;
          y0 = newY0;
        }
        const next = zones.slice();
        next[g.index] = { ...z, x0, y0, w, h };
        onChange(next);
        return;
      }
    },
    [toImageCoords, zones, onChange, imgW, imgH],
  );

  const endGesture = useCallback(
    (e: React.PointerEvent<Element>) => {
      const g = gestureRef.current;
      if (g.kind === "draw") {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // pointer already released
        }
        // Compute the final box from the gesture ref (always current), NOT
        // from `draft` state — during a synchronous pointerDown→Move→Up
        // burst the `setDraft` from Move isn't committed before Up's handler
        // closure was captured, so `draft` would read stale (null).
        const x0 = Math.min(g.startX, g.curX);
        const y0 = Math.min(g.startY, g.curY);
        const w = Math.abs(g.curX - g.startX);
        const h = Math.abs(g.curY - g.startY);
        if (w >= MIN_ZONE_PX && h >= MIN_ZONE_PX) {
          onChange([
            ...zones,
            {
              x0,
              y0,
              w,
              h,
              source: "manual",
            },
          ]);
        }
        setDraft(null);
      } else if (g.kind !== "none") {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      gestureRef.current = { kind: "none" };
    },
    [zones, onChange],
  );

  // ---- box interactions ------------------------------------------------
  const beginMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, index: number) => {
      e.preventDefault();
      e.stopPropagation();
      const z = zones[index];
      if (!z) return;
      const pt = toImageCoords(e.clientX, e.clientY);
      if (!pt || z.x0 === undefined) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      gestureRef.current = {
        kind: "move",
        index,
        offsetX: pt.x - z.x0,
        offsetY: pt.y - z.y0,
      };
      setFocusedIndex(index);
    },
    [zones, toImageCoords],
  );

  const beginResize = useCallback(
    (
      e: React.PointerEvent<Element>,
      index: number,
      edges: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean },
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const z = zones[index];
      if (!z || z.x0 === undefined || z.w === undefined) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      gestureRef.current = {
        kind: "resize",
        index,
        edgeLeft: !!edges.left,
        edgeRight: !!edges.right,
        edgeTop: !!edges.top,
        edgeBottom: !!edges.bottom,
      };
      setFocusedIndex(index);
    },
    [zones],
  );

  const deleteZone = useCallback(
    (index: number) => {
      const next = zones.slice();
      next.splice(index, 1);
      onChange(next);
      setFocusedIndex(null);
    },
    [zones, onChange],
  );

  const clearAll = useCallback(() => {
    onChange([]);
    setFocusedIndex(null);
  }, [onChange]);

  const undo = useCallback(() => {
    if (zones.length === 0) return;
    onChange(zones.slice(0, -1));
  }, [zones, onChange]);

  const onBoxKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteZone(index);
      }
    },
    [deleteZone],
  );

  // Convert source-px zone → absolute-pixel CSS for the overlay divs.
  // Uses the live viewport (letterbox offset + scale) so boxes sit on top of
  // the visible image pixels they cover, NOT on the container as a whole.
  // Falls back to a percentage layout (approximate) before first measure.
  const toStyle = useCallback(
    (z: RedactionZone): React.CSSProperties => {
      const x0 = z.x0 ?? 0;
      const w = z.w ?? imgW;
      const vp = getViewport();
      if (!vp) {
        // Pre-measure fallback (briefly visible on first paint).
        return {
          position: "absolute",
          left: `${(x0 / imgW) * 100}%`,
          top: `${(z.y0 / imgH) * 100}%`,
          width: `${(w / imgW) * 100}%`,
          height: `${(z.h / imgH) * 100}%`,
        };
      }
      return {
        position: "absolute",
        left: vp.ox + x0 * vp.scale,
        top: vp.oy + z.y0 * vp.scale,
        width: w * vp.scale,
        height: z.h * vp.scale,
      };
    },
    [getViewport, imgW, imgH],
  );

  const draftStyle = useMemo<React.CSSProperties | null>(() => {
    if (!draft || imgW === 0 || imgH === 0) return null;
    const vp = getViewport();
    const x0 = Math.min(draft.x0, draft.x1);
    const y0 = Math.min(draft.y0, draft.y1);
    const w = Math.abs(draft.x1 - draft.x0);
    const h = Math.abs(draft.y1 - draft.y0);
    if (!vp) {
      return {
        position: "absolute",
        left: `${(x0 / imgW) * 100}%`,
        top: `${(y0 / imgH) * 100}%`,
        width: `${(w / imgW) * 100}%`,
        height: `${(h / imgH) * 100}%`,
      };
    }
    return {
      position: "absolute",
      left: vp.ox + x0 * vp.scale,
      top: vp.oy + y0 * vp.scale,
      width: w * vp.scale,
      height: h * vp.scale,
    };
  }, [draft, getViewport, imgW, imgH]);

  return (
    <div className="flex flex-col gap-3">
      {/* Banner: differs between "review detected boxes" and "draw your own". */}
      <div
        className={
          isEmpty
            ? "flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4"
            : "flex items-start gap-3 rounded-lg border border-success/30 bg-success/5 p-4"
        }
        role="status"
      >
        <Eraser className="mt-0.5 h-5 w-5 shrink-0 text-foreground" aria-hidden />
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-semibold text-foreground">
            {isEmpty
              ? t("patient.newRequest.redaction.manualModeBanner")
              : t("patient.newRequest.redaction.autoDetectedBanner")}
          </p>
        </div>
      </div>

      {/* Image + overlay.
          The OUTER div is a full-width flex frame that centers the editing
          surface. The INNER div (containerRef) is the actual pointer surface
          and it SHRINK-WRAPS the image (inline-block / fit-content), so its
          getBoundingClientRect() always equals the image's rendered rect.
          That means there is no letterbox offset to reverse-compute: a click
          at the surface's top-left corner maps directly to source pixel (0,0),
          and a click at the bottom-right maps to (imgW, imgH). This is what
          makes drawn boxes land exactly on the pixels they cover, both in the
          editor and in the final redacted canvas — regardless of the image's
          natural size or EXIF orientation.

          Do NOT switch the <img> to `w-full`: that forces the element to the
          full container width, upscaling small photos (the "zoomed" symptom)
          and introducing letterbox padding whose centering the offset math in
          getViewport() then has to undo. Keep `max-w-full` so the image is
          only ever downscaled (never upscaled) and the surface hugs it. */}
      <div className="flex justify-center">
        <div
          ref={containerRef}
          className="relative inline-block max-w-full touch-none select-none overflow-hidden rounded-lg border border-border bg-muted/30"
          style={{ maxHeight: "24rem" }}
          onPointerDown={beginDraw}
          onPointerMove={onPointerMove}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
        >
          {/* eslint-disable-next-line jsx-a11y/img-redundant-alt -- descriptive alt */}
          <img
            src={imageUrl}
            alt={t("patient.newRequest.redaction.originalAlt")}
            draggable={false}
            // pointer-events-none so the image never becomes the pointer target —
            // the surface handles all draw gestures. Without this, a click on the
            // photo sets e.target = <img>, which (before the guard fix) would
            // abort the draw. Keeping it makes the surface behave as one canvas.
            // imageOrientation: from-image is the modern default but set
            // explicitly so EXIF-rotated phone photos render in their correct
            // orientation AND naturalWidth/Height match what the user sees.
            style={{
              pointerEvents: "none",
              imageOrientation: "from-image",
            }}
            className="block max-h-96 max-w-full select-none"
          />
          {/* Existing zones */}
          {zones.map((z, i) => (
          <button
            key={i}
            type="button"
            className="absolute cursor-move border-2 border-primary bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={toStyle(z)}
            onPointerDown={(e) => beginMove(e, i)}
            onPointerMove={onPointerMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            onKeyDown={(e) => onBoxKeyDown(e, i)}
            onFocus={() => setFocusedIndex(i)}
            onBlur={() => setFocusedIndex((c) => (c === i ? null : c))}
            aria-label={t("patient.newRequest.redaction.areaLabel", {
              n: i + 1,
            })}
          >
            {/* Delete control — top-right. */}
            <span
              role="button"
              tabIndex={focusedIndex === i ? 0 : -1}
              className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-danger text-danger-foreground shadow"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
              }}
              onClick={(e) => {
                e.stopPropagation();
                deleteZone(i);
              }}
              aria-label={t("patient.newRequest.redaction.deleteArea")}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </span>
            {/* Resize handles (visible when focused). */}
            {focusedIndex === i ? (
              <>
                <span
                  className="absolute -left-1 -top-1 h-3 w-3 cursor-nwse-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) =>
                    beginResize(e, i, { left: true, top: true })
                  }
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
                <span
                  className="absolute -right-1 top-1/2 h-3 w-3 cursor-ew-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) => beginResize(e, i, { right: true })}
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
                <span
                  className="absolute -left-1 top-1/2 h-3 w-3 cursor-ew-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) => beginResize(e, i, { left: true })}
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
                <span
                  className="absolute -bottom-1 -right-1 h-3 w-3 cursor-nwse-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) =>
                    beginResize(e, i, { right: true, bottom: true })
                  }
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
                <span
                  className="absolute -bottom-1 left-1/2 h-3 w-3 cursor-ns-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) => beginResize(e, i, { bottom: true })}
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
                <span
                  className="absolute left-1/2 -top-1 h-3 w-3 cursor-ns-resize rounded-full border border-background bg-primary"
                  onPointerDown={(e) => beginResize(e, i, { top: true })}
                  onPointerMove={onPointerMove}
                  onPointerUp={endGesture}
                  onPointerCancel={endGesture}
                />
              </>
            ) : null}
          </button>
        ))}
        {/* Draft (draw-in-progress) preview */}
        {draftStyle ? (
          <div
            className="pointer-events-none absolute border-2 border-dashed border-primary bg-black/40"
            style={draftStyle}
          />
        ) : null}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {t("patient.newRequest.redaction.dragHint")}
      </p>

      {/* Action row */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={onConfirm}
          disabled={isEmpty || rendering}
          loading={rendering}
          leftIcon={!rendering ? <Upload className="h-4 w-4" /> : undefined}
        >
          {rendering
            ? t("patient.newRequest.redaction.redacting")
            : t("patient.newRequest.redaction.uploadRedacted")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={undo}
          disabled={zones.length === 0}
        >
          {t("patient.newRequest.redaction.undo")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={clearAll}
          disabled={zones.length === 0}
        >
          {t("patient.newRequest.redaction.clearAll")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRetake}
          className="ml-auto"
          leftIcon={<RefreshCw className="h-4 w-4" />}
        >
          {t("patient.newRequest.redaction.retake")}
        </Button>
      </div>
    </div>
  );
}
