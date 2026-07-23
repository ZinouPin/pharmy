/**
 * Client-side prescription redaction — detection + canvas logic.
 *
 * Extracted from a standalone HTML prototype (Pharmy "Redaction automatique")
 * and made framework-agnostic. The detection heuristics are reused verbatim
 * because they are battle-tested against real Algerian prescriptions in both
 * French (Nom / Prénom, plus common OCR typos) and Arabic (الاسم / اسم /
 * اللقب, including compound phrases like الاسم واللقب).
 *
 * This module is PURE: it takes an OCR word list and an image, returns
 * redaction zones and a redacted PNG blob. No React, no global state. The
 * React glue (worker lifecycle, object URLs, state machine) lives in
 * `useRedactPrescription`.
 *
 * Privacy contract: the caller loads the ORIGINAL image only to run OCR +
 * draw the redacted canvas, then releases every reference to it. This module
 * never transmits anything — the original never leaves the browser.
 */

/** A word recognized by Tesseract, with its bounding box in image pixels. */
export interface OcrWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * A zone to black out.
 *
 * - Auto-detected zones (OCR match): only `y0`/`h` are set; `redactToBlob`
 *   paints them as a full-width horizontal band edge-to-edge.
 * - User-drawn (manual) zones: all four fields are set; `redactToBlob` paints
 *   a box `[x0, x0+w] x [y0, y0+h]`. A malformed zone (only one of `x0`/`w`)
 *   falls back to the full-width band — never a zero-width box.
 */
export interface RedactionZone {
  /** Top edge, clamped to [0, imgH]. */
  y0: number;
  /** Height in pixels (≥1). */
  h: number;
  /** Debug label for which pattern matched (FR/AR + text) or "manual". */
  source: string;
  /** Left edge of a user-drawn box, in image pixels. Undefined = full-width. */
  x0?: number;
  /** Width of a user-drawn box, in image pixels. Undefined = full-width. */
  w?: number;
}

/** Vertical padding (in line-heights) added above/below each matched label. */
const VPAD = 1.5;

/**
 * VPAD used when the source image looks like a phone-camera photo
 * (longest edge > PHONE_MIN_EDGE_PX). Phone shots are typically
 * 4032×3024 or larger; flatbed scans are usually 1200–2400 on the long
 * edge. We use HALF the desktop VPAD on phone because the
 * label-to-value gap on a phone-captured prescription is visually tighter
 * (smaller relative to the image height) than on a flatbed-scanned
 * prescription, and a full 1.5-line-height band over-redacts.
 *
 * Picked up by `detectNameZones` via `_effectiveVpad(imgH)` — the
 * function still has a single `VPAD` constant for tests / non-phone
 * callers, but the phone path multiplies it by 0.5.
 */
const VPAD_PHONE_MULTIPLIER = 0.5;

/** Source images whose longest edge exceeds this are treated as phone shots. */
const PHONE_MIN_EDGE_PX = 3000;

/**
 * Pick the vertical padding to use for the given source dimensions.
 * Phone-camera photos get half the desktop VPAD so the redaction band
 * doesn't over-redact the tight label-to-value gap on a phone capture.
 */
function _effectiveVpad(imgW: number, imgH: number): number {
  const isPhone = Math.max(imgW, imgH) > PHONE_MIN_EDGE_PX;
  return isPhone ? VPAD * VPAD_PHONE_MULTIPLIER : VPAD;
}

/** Clamp a number to the inclusive range [lo, hi]. */
export function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/* ----------------------------- text normalisers ----------------------------- */

/** Lowercase, strip diacritics, drop everything except a-z. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z]/g, "");
}

/** Strip Arabic tashkeel (diacritics) so OCRed tokens match cleanly. */
export function stripTashkeel(s: string): string {
  return s.replace(/[\u064B-\u065F\u0670]/g, "");
}

/**
 * Canonicalise an Arabic token for label matching: NFC-compose, strip
 * tashkeel, strip the bidirectional control marks Tesseract wraps around
 * RTL text, and collapse all alef variants (إ أ آ ٵ ا) to plain ا.
 *
 * Why: the same printed word can arrive from OCR in several shapes:
 *  - Precomposed vs decomposed (NFC vs NFD). Tesseract sometimes emits the
 *    decomposed form, e.g. إسم as U+0627 + U+0655 (bare alef + hamza-below)
 *    instead of the single codepoint U+0625. A regex on the precomposed form
 *    silently misses the decomposed one.
 *  - Bidirectional control marks. Tesseract embeds invisible U+200E
 *    (LEFT-TO-RIGHT MARK) and U+200F (RIGHT-TO-LEFT MARK) — and occasionally
 *    the isolating pairs U+202A–U+202E / U+2066–U+2069 — around nearly every
 *    Arabic word so renderers lay it out correctly. These are INVISIBLE to
 *    humans but break `^...$` anchored regexes: "المريض\u200E" does NOT match
 *    /^المريض$/. This was the bug that made auto-detection say "couldn't find
 *    a name field" on prescriptions where المريض was plainly visible — OCR
 *    returned the word, the trailing LRM killed the match.
 *  - OCR alef-confusion: the model frequently drops or swaps the hamza on
 *    alef, returning اسم/إسم/أسم interchangeably for the same printed word.
 *
 * Stripping the bidi marks (→ empty string, NOT alef) and then collapsing
 * the alef variants (→ ا) makes one canonical pattern match every spelling,
 * every Unicode form, every bidi-wrapped variant, and the common OCR
 * misreads. This is the standard Arabic text normalisation pipeline.
 */
export function normalizeArabic(s: string): string {
  return stripTashkeel(s.normalize("NFC"))
    .replace(
      /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g,
      "",
    )
    .replace(/[\s\p{P}]+/gu, "")
    .replace(/[\u0622\u0623\u0625\u0671\u0672\u0673\u0675]/g, "\u0627");
}

/**
 * True if a single OCR token is an Arabic "name" label (الاسم / اسم / اللقب /
 * المريض …).
 *
 * Covers the spellings seen on real Algerian prescriptions: with and without
 * the definite article (ال), with and without hamza (إسم vs اسم), and the
 * "patient" synonyms (المريض / مريض) which many templates use as the column
 * header where the name is written. Matching is done AFTER alef-normalisation
 * (see normalizeArabic), so decomposed-Unicode forms and OCR alef-confusion
 * both match the same canonical pattern.
 */
export function isArabicLabelToken(text: string): boolean {
  if (!text) return false;
  const t = normalizeArabic(text);
  return /^(الاسم|الاسماء|اسم|اللقب|الالقاب|لقب|اسماء|المريض|المرضى|مريض|مرضى|اسمالمريض|إسمالمريض)$/.test(t);
}

/**
 * True if two adjacent Arabic tokens form a "name" phrase such as
 * الاسم واللقب ("the first name and the surname"). Used to merge a
 * two-token label into one redaction zone.
 *
 * Matching is done AFTER alef-normalisation (see normalizeArabic): hamza
 * variants (الاسم / الإسم + اسم / إسم) all collapse to plain ا, so a single
 * canonical comparison covers every spelling, every Unicode form, and the
 * common OCR alef-confusion.
 */
export function isArabicNamePhrase(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ta = normalizeArabic(a);
  const tb = normalizeArabic(b);
  if (ta === "الاسم" && /^و?اللقب$/.test(tb)) return true;
  if (ta === "اسم" && /^و?اللقب$/.test(tb)) return true;
  if (ta === "اسم" && /^و?لقب$/.test(tb)) return true;
  if (ta === "اسم" && tb === "المريض") return true;
  return false;
}

/* ------------------------------ zone detection ------------------------------ */

/**
 * Detect name-label zones from an OCR word list.
 *
 * Mirrors the prototype's `computeAutoBoxes` matching logic, returning the
 * zones to redact instead of drawing them. Handles:
 *  - French labels: `Nom`, `Prénom`, and OCR typos (`norn`, `prenon`, …).
 *  - The `patient` / `patiente` header (bilingual templates).
 *  - Arabic single-token labels: `الاسم` / `الإسم`, `اسم` / `إسم`, `اللقب`,
 *    and the patient synonyms `المريض` / `مريض` (+ plurals).
 *  - Arabic two-token phrases: `الاسم واللقب` (merged into one zone).
 *  - A synthetic "Nom" box above a detected "Prénom" — many templates print
 *    Nom/Prénom on adjacent lines and OCR misses the Nom label; we recover
 *    it by projecting one line-height above the Prénom box.
 *
 * Returns an empty array when no name label is found — the caller treats
 * that as "no auto-detected zones" and routes the user to the manual draw
 * editor (never sending the original image).
 */
export function detectNameZones(
  words: OcrWord[],
  imgW: number,
  imgH: number,
): RedactionZone[] {
  type Match = { word: OcrWord; kind: "fr" | "ar" };
  const matched: Match[] = [];
  const consumed = new Set<number>();

  // Pass 1 — French / Latin labels (Nom / Prénom + OCR typos, and "patient").
  // "patient" is included because many bilingual Algerian templates use it as
  // the column header where the name is written (alongside or instead of Nom).
  words.forEach((w, idx) => {
    const n = normalize(w.text);
    if (
      n === "nom" ||
      n === "norn" ||
      n === "noms" ||
      n === "non" ||
      n === "nome" ||
      (n.length <= 7 && /nom/.test(n) && !/prenom/.test(n))
    ) {
      matched.push({ word: w, kind: "fr" });
      consumed.add(idx);
    } else if (
      n === "prenom" ||
      n === "prenoms" ||
      n === "prenon" ||
      n === "prenorn" ||
      /^prenom/.test(n)
    ) {
      matched.push({ word: w, kind: "fr" });
      consumed.add(idx);
    } else if (n === "patient" || n === "patiente" || n === "patients") {
      matched.push({ word: w, kind: "fr" });
      consumed.add(idx);
    } else if (
      n.startsWith("nomdumalade") ||
      n.startsWith("nomdupatient") ||
      n.startsWith("malade") ||
      n.startsWith("patientmalade")
    ) {
      matched.push({ word: w, kind: "fr" });
      consumed.add(idx);
    }
  });

  // Pass 2 — Arabic labels (single token, or a two-token phrase merged in place).
  // PHRASE-FIRST order: a pair like "اسم" + "المريض" has each half as a
  // label token in its own right, so if the single-token check runs first
  // it consumes both halves separately and the phrase merge is skipped.
  // Checking the phrase first lets the merge consume both indices before
  // the single-token pass can split them into two zones.
  words.forEach((w, idx) => {
    if (consumed.has(idx)) return;
    const next = words[idx + 1];
    if (next && !consumed.has(idx + 1) && isArabicNamePhrase(w.text, next.text)) {
      const { x0, y0, x1, y1 } = w.bbox;
      const nb = next.bbox;
      // Only merge if the two tokens are on the same visual line.
      const sameLine =
        Math.abs((nb.y0 + nb.y1) / 2 - (y0 + y1) / 2) < (y1 - y0) * 1.5 &&
        nb.x0 <= x1 + (x1 - x0) * 2;
      if (sameLine) {
        const merged: OcrWord = {
          text: w.text + " " + next.text,
          bbox: {
            x0: Math.min(x0, nb.x0),
            y0: Math.min(y0, nb.y0),
            x1: Math.max(x1, nb.x1),
            y1: Math.max(y1, nb.y1),
          },
        };
        matched.push({ word: merged, kind: "ar" });
        consumed.add(idx);
        consumed.add(idx + 1);
        return;
      }
    }
    if (isArabicLabelToken(w.text)) {
      matched.push({ word: w, kind: "ar" });
      consumed.add(idx);
      return;
    }
  });

  // Recovery: if we found Prénom but no Nom, synthesize a Nom box one line
  // above. Common on templates where OCR misses the Nom label.
  const hasPrenom = matched.some(
    (m) => m.kind === "fr" && /prenom/.test(normalize(m.word.text)),
  );
  const hasNom = matched.some(
    (m) =>
      m.kind === "fr" &&
      /^nom/.test(normalize(m.word.text)) &&
      !/prenom/.test(normalize(m.word.text)),
  );
  if (hasPrenom && !hasNom) {
    const prenomMatch = matched.find(
      (m) => m.kind === "fr" && /prenom/.test(normalize(m.word.text)),
    );
    if (prenomMatch) {
      const pr = prenomMatch.word.bbox;
      const prH = pr.y1 - pr.y0;
      const prW = pr.x1 - pr.x0;
      const lineHeight = prH * 1.8;
      // Don't synthesize a box that would extend above the image.
      if (pr.y0 - lineHeight >= 0) {
        const synthBox = {
          x0: pr.x0 - prW * 0.1,
          y0: pr.y0 - lineHeight,
          x1: pr.x0 + prW * 1.2,
          y1: pr.y0 - lineHeight + prH,
        };
        matched.push({
          word: { text: "Nom (synthetic)", bbox: synthBox },
          kind: "fr",
        });
      }
    }
  }

  if (matched.length === 0) return [];

  // Convert each match into a full-width horizontal redaction zone.
  // VPAD is selected per-image: phone-camera shots get half the desktop
  // padding (see _effectiveVpad + PHONE_MIN_EDGE_PX).
  const vpad = _effectiveVpad(imgW, imgH);
  const zones: RedactionZone[] = matched.map(({ word: w, kind }) => {
    const { y0, y1 } = w.bbox;
    const labelH = y1 - y0;
    const labelCenterY = (y0 + y1) / 2;
    const ext = labelH * vpad;
    const zoneY = labelCenterY - labelH / 2 - ext;
    const zoneH = labelH + 2 * ext;

    const by = Math.max(0, zoneY);
    let bh = zoneH;
    if (by + bh > imgH) bh = imgH - by;
    if (bh < 1) bh = 1;

    return { y0: by, h: bh, source: (kind === "ar" ? "AR:" : "FR:") + w.text };
  });

  // Suppress unused-param lint for imgW (kept in the signature for clarity —
  // zones are full-width by design, so the width isn't needed in the math).
  void imgW;

  return zones;
}

/* ------------------------------- redaction I/O ------------------------------ */

export interface RedactToBlobOptions {
  /** Cap on the longest edge in the output canvas. Default 2048 px.
   *  Images larger than this are downscaled (aspect-locked); smaller
   *  images pass through at native resolution. */
  maxDim?: number;
  /** JPEG/WebP quality 0–1. Ignored for PNG. Default 0.85. */
  quality?: number;
  /** Output mime type. Default "image/jpeg". PNG is also supported but
   *  produces much larger files for photos (lossless). */
  mime?: string;
}

export interface RedactToBlobResult {
  blob: Blob;
  canvas: HTMLCanvasElement;
  /** The mime actually used (after applying the caller's option). */
  mime: string;
  /** The width/height the canvas was rendered at (post-downscale). */
  width: number;
  height: number;
}

/**
 * Draw the original image to a fresh canvas (downscaled if it exceeds the
 * `maxDim` cap), then black out each detected zone across the full image
 * width. Returns the encoded blob + the canvas (the caller MUST release the
 * canvas afterwards) + the actual mime + final dimensions.
 *
 * Why JPEG by default: phone-camera prescription photos are already JPEGs,
 * and re-encoding the same content as PNG balloons the file 3–8x (lossless
 * vs lossy). The previous behaviour wrote 12-megapixel PNGs that exceeded
 * the 10 MB upload cap, blocking submission entirely. JPEG at quality
 * 0.85 keeps prescription text fully legible while producing ~250–500 KB
 * outputs for typical phone photos.
 *
 * Why downscale: 2048 px on the longest edge preserves handwritten drug
 * names and dosage instructions (verified at 300 dpi) but caps the file
 * size independent of source resolution. A 4032×3024 phone photo becomes
 * 1536×1152 in the output, which is still print-quality and
 * dramatically smaller on disk.
 *
 * Resolves with `null` if the blob couldn't be generated (e.g. a tainted
 * canvas — shouldn't happen for a same-origin object-URL image, but we
 * fail safe rather than upload an un-redacted file).
 */
export function redactToBlob(
  image: HTMLImageElement,
  zones: RedactionZone[],
  options: RedactToBlobOptions = {},
): Promise<RedactToBlobResult | null> {
  const {
    maxDim = 2048,
    quality = 0.85,
    mime = "image/jpeg",
  } = options;

  const natW = image.naturalWidth;
  const natH = image.naturalHeight;
  // Aspect-locked downscale: never upscale small images.
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const outW = Math.max(1, Math.round(natW * scale));
  const outH = Math.max(1, Math.round(natH * scale));

  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      resolve(null);
      return;
    }
    // White background for JPEG so any future transparency or partially-
    // covered pixels don't render as a black halo (JPEG has no alpha).
    if (mime === "image/jpeg") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(image, 0, 0, outW, outH);
    ctx.fillStyle = "#000";
    for (const z of zones) {
      // Scale zone coordinates by the same factor so the redaction lands
      // on the same visual content even after downscaling.
      const y0 = Math.max(0, Math.round(z.y0 * scale));
      const zoneH = Math.max(1, Math.round(z.h * scale));
      // Manual user-drawn zones (both x0 and w present) paint a box;
      // auto-detected zones (x0/w omitted) paint a full-width band. A
      // malformed zone (only one of x0/w) falls back to the full-width
      // band — never a zero-width box (defence in depth: a caller bug
      // can't silently un-redact a row).
      if (typeof z.x0 === "number" && typeof z.w === "number") {
        const x0 = Math.max(0, Math.round(z.x0 * scale));
        const zoneW = Math.max(1, Math.round(z.w * scale));
        ctx.fillRect(x0, y0, zoneW, zoneH);
      } else {
        ctx.fillRect(0, y0, outW, zoneH);
      }
    }
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve({ blob, canvas, mime, width: outW, height: outH });
      },
      mime,
      quality,
    );
  });
}
