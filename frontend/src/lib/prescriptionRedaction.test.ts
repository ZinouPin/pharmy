import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { MAX_IMAGE_BYTES } from "@/lib/imageValidation";
import {
  detectNameZones,
  isArabicLabelToken,
  isArabicNamePhrase,
  normalize,
  normalizeArabic,
  redactToBlob,
  stripTashkeel,
  type OcrWord,
  type RedactionZone,
} from "@/lib/prescriptionRedaction";

const IMG_W = 1000;
const IMG_H = 1400;

/** Helper: build an OcrWord at a given position. */
function word(
  text: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): OcrWord {
  return { text, bbox: { x0, y0, x1, y1 } };
}

/** Build a minimal HTMLImageElement mock with the given naturalWidth/Height. */
function fakeImage(w: number, h: number): HTMLImageElement {
  return { naturalWidth: w, naturalHeight: h } as unknown as HTMLImageElement;
}

/**
 * jsdom doesn't implement HTMLCanvasElement.getContext, so we stub
 * document.createElement("canvas") for the redactToBlob tests. The stub
 * records every paint/rect call and lets us control the toBlob result
 * (and observe the dimensions and mime the function actually used).
 */
function installCanvasMock(opts: { blobSizeBytes?: number } = {}) {
  const blobSize = opts.blobSizeBytes ?? 500_000; // 500 KB default
  const calls = {
    createCount: 0,
    width: 0,
    height: 0,
    fillRects: [] as Array<{ x: number; y: number; w: number; h: number }>,
    drawImageArgs: [] as unknown[],
    toBlobArgs: [] as Array<{ mime: string; quality?: number }>,
  };

  const fakeBlob = new Blob([new Uint8Array(blobSize)], { type: "image/jpeg" });
  const original = document.createElement.bind(document);

  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag !== "canvas") return original(tag);
    calls.createCount += 1;
    const canvas: Record<string, unknown> = {
      width: 0,
      height: 0,
      getContext: () => {
        const ctx = {
          fillStyle: "",
          fillRect: (x: number, y: number, w: number, h: number) => {
            calls.fillRects.push({ x, y, w, h });
          },
          drawImage: (...args: unknown[]) => {
            calls.drawImageArgs.push(args);
          },
        };
        return ctx;
      },
      toBlob: (
        cb: (b: Blob | null) => void,
        mime?: string,
        quality?: number,
      ) => {
        calls.toBlobArgs.push({ mime: mime ?? "", quality });
        // Defer to mimic the browser's async encoder.
        void Promise.resolve().then(() => cb(fakeBlob));
      },
    };
    // Read-back getters so the function sees the width/height it set.
    Object.defineProperty(canvas, "width", {
      get() {
        return calls.width;
      },
      set(v: number) {
        calls.width = v;
      },
    });
    Object.defineProperty(canvas, "height", {
      get() {
        return calls.height;
      },
      set(v: number) {
        calls.height = v;
      },
    });
    return canvas as unknown as HTMLCanvasElement;
  });

  return calls;
}

describe("normalize / stripTashkeel", () => {
  it("strips accents and lowercases", () => {
    expect(normalize("Prénom")).toBe("prenom");
    expect(normalize("NOM")).toBe("nom");
    expect(normalize("Élève")).toBe("eleve");
  });

  it("removes non-a-z after normalisation", () => {
    expect(normalize("N°3")).toBe("n");
    expect(normalize("a-b_c")).toBe("abc");
  });

  it("strips Arabic tashkeel", () => {
    // الاسم with fatha/kasra diacritics → clean.
    expect(stripTashkeel("\u0627\u0644\u0627\u0633\u0645")).toBe("الاسم");
  });
});

describe("isArabicLabelToken", () => {
  it("accepts common Arabic name labels", () => {
    expect(isArabicLabelToken("الاسم")).toBe(true);
    expect(isArabicLabelToken("اسم")).toBe(true);
    expect(isArabicLabelToken("اللقب")).toBe(true);
    expect(isArabicLabelToken("لقب")).toBe(true);
  });

  it("accepts hamza-spelling variants (الإسم / إسم)", () => {
    // Hamza after the lam (الإسم) and the bare hamza form (إسم) are both
    // common on Algerian prescriptions; both must be redacted.
    expect(isArabicLabelToken("الإسم")).toBe(true);
    expect(isArabicLabelToken("إسم")).toBe(true);
  });

  it("matches the DECOMPOSED Unicode form Tesseract sometimes emits", () => {
    // Regression: Tesseract can return إسم in NFD form (bare alef U+0627 +
    // hamza-below U+0655 + س م) instead of the precomposed codepoint U+0625.
    // An exact-precomposed regex silently misses it, so auto-detection fails
    // even though the printed word is plainly "إسم". Alef-normalisation
    // collapses both forms to plain ا before matching, so both must pass.
    const decomposedIsm = "إسم".normalize("NFD");
    expect(decomposedIsm).not.toBe("إسم"); // sanity: it really is a different byte sequence
    expect(isArabicLabelToken(decomposedIsm)).toBe(true);

    const decomposedAlIsm = "الإسم".normalize("NFD");
    expect(isArabicLabelToken(decomposedAlIsm)).toBe(true);
  });

  it("survives OCR alef-confusion (أسماء / إسماء read for اسماء)", () => {
    // OCR frequently swaps/drops the hamza on alef. After alef-normalisation
    // every variant must match the same canonical pattern.
    expect(isArabicLabelToken("أسماء")).toBe(true); // hamza-on-top misread
    expect(isArabicLabelToken("إسماء")).toBe(true); // hamza-below misread
  });

  it("matches labels wrapped in Tesseract's bidirectional control marks", () => {
    // Regression (the bug the user actually hit): Tesseract embeds invisible
    // U+200E (LEFT-TO-RIGHT MARK) and U+200F (RIGHT-TO-LEFT MARK) around
    // nearly every Arabic word so renderers lay it out correctly. These are
    // invisible to humans but break /^...$/ anchored regexes: "المريض\u200E"
    // does NOT match /^المريض$/, so auto-detection said "couldn't find a name
    // field" on prescriptions where المريض was plainly visible. Verified
    // against a real prescription: OCR returned "المريض" + trailing LRM at
    // 41% confidence, the matcher missed it because of the trailing mark.
    // The fix strips U+200E/200F (and the bidi-isolate pairs) in
    // normalizeArabic before matching. These strings mirror the exact bytes
    // Tesseract produced.
    const LRM = "\u200E";
    const RLM = "\u200F";
    expect(isArabicLabelToken(`المريض${LRM}`)).toBe(true); // trailing LRM (the actual failure)
    expect(isArabicLabelToken(`${RLM}المريض${LRM}`)).toBe(true); // wrapped
    expect(isArabicLabelToken(`${RLM}إسم${LRM}`)).toBe(true);
    // Bidi isolating pairs (rare but emitted by some Tesseract builds).
    const FSI = "\u2068";
    const PDI = "\u2069";
    expect(isArabicLabelToken(`${FSI}اللقب${PDI}`)).toBe(true);
  });

  it("accepts the patient synonyms (المريض / مريض + plurals)", () => {
    expect(isArabicLabelToken("المريض")).toBe(true);
    expect(isArabicLabelToken("مريض")).toBe(true);
    expect(isArabicLabelToken("المرضى")).toBe(true);
    expect(isArabicLabelToken("مرضى")).toBe(true);
  });

  it("rejects non-label tokens", () => {
    expect(isArabicLabelToken("محمد")).toBe(false); // a name, not a label
    expect(isArabicLabelToken("")).toBe(false);
    expect(isArabicLabelToken("دواء")).toBe(false); // "medication"
  });

  it("accepts the multi-word label اسم المريض (the user's actual case)", () => {
    // Regression: Tesseract commonly returns the printed "اسم المريض :" label
    // as a single OCR token — "اسم المريض" with a space, sometimes with a
    // trailing colon. Before the fix, neither the single-token regex matched
    // (it was anchored ^...$ and the space broke it) nor the two-token
    // phrase handler (it only covered اسم + اللقب). The whole prescription
    // fell into the manual-mode banner even though the label was plainly
    // visible. After normalizeArabic strips whitespace, "اسم المريض"
    // collapses to "اسمالمریض" (المريض = ا ل م ر ي ض, with the ي) and the
    // new alternation matches it.
    expect(isArabicLabelToken("اسم المريض")).toBe(true);
    expect(isArabicLabelToken("اسم المريض :")).toBe(true); // trailing colon
    expect(isArabicLabelToken("اسم  المريض")).toBe(true); // double space
  });

  it("accepts the hamza-spelling variant إسم المريض", () => {
    // The hamza-on-alef form (إسم, with U+0625) is equally common on
    // Algerian prescriptions — many templates use إسم instead of اسم.
    // The bare إسم token was already matched via the alef-collapse in
    // normalizeArabic (إ → ا), so functionally this would work without the
    // explicit regex entry. We add the explicit pattern anyway as a
    // defensive self-documentation: if a future change to normalizeArabic
    // drops the alef collapse, the multi-word pattern still matches. The
    // canonical form here uses U+0625 (إ) directly, NOT the Farsi Yeh
    // U+06CC (ی) variant — see AGENTS.md.
    expect(isArabicLabelToken("إسم المريض")).toBe(true);
    expect(isArabicLabelToken("إسم المريض :")).toBe(true); // trailing colon
    // The decomposed-Unicode form Tesseract sometimes emits (إ as
    // bare alef + hamza-below rather than the precomposed codepoint) also
    // matches: alef-normalisation collapses both to plain ا.
    const decomposed = "إسم المريض".normalize("NFD");
    expect(decomposed).not.toBe("إسم المريض"); // sanity: it really is a different byte sequence
    expect(isArabicLabelToken(decomposed)).toBe(true);
  });

  it("accepts the whitespace-collapsed canonical form اسمالمریض", () => {
    // Pins the normalizeArabic change: the regex looks for "اسمالمریض" (no
    // space) because the canonical form is built after whitespace stripping.
    // The exposed API still takes the human-readable "اسم المريض" — the
    // collapse happens inside normalizeArabic.
    expect(isArabicLabelToken("اسمالمريض")).toBe(true);
  });

  it("rejects doctor-name and other non-patient multi-word labels", () => {
    // Privacy safety net: the user's prescription also printed "الطبيب
    // المعالج:" (the treating doctor) and "اسم الطبيب" is a common label on
    // prescriptions. The doctor name is a separate PII decision and the user
    // should be the one to redact it — auto-redacting it would silently hide
    // a row the user might not have wanted hidden.
    expect(isArabicLabelToken("اسم الطبيب")).toBe(false);
    expect(isArabicLabelToken("الطبيب المعالج")).toBe(false);
  });
});

describe("isArabicNamePhrase", () => {
  it("recognises الاسم واللقب (first name and surname)", () => {
    expect(isArabicNamePhrase("الاسم", "واللقب")).toBe(true);
    expect(isArabicNamePhrase("الاسم", "اللقب")).toBe(true);
  });

  it("recognises the hamza-spelling variant الإسم واللقب", () => {
    expect(isArabicNamePhrase("الإسم", "واللقب")).toBe(true);
    expect(isArabicNamePhrase("الإسم", "اللقب")).toBe(true);
  });

  it("recognises اسم + لقب variants", () => {
    expect(isArabicNamePhrase("اسم", "اللقب")).toBe(true);
    expect(isArabicNamePhrase("اسم", "لقب")).toBe(true);
  });

  it("rejects unrelated token pairs", () => {
    expect(isArabicNamePhrase("الاسم", "محمد")).toBe(false);
    expect(isArabicNamePhrase("", "واللقب")).toBe(false);
  });

  it("recognises اسم + المريض (the user's actual case, Tesseract-split)", () => {
    // Regression: Tesseract sometimes splits the printed "اسم المريض :" label
    // into two OCR tokens: "اسم" then "المريض". The phrase handler must
    // recognise the pair so the whole row is redacted as one zone.
    expect(isArabicNamePhrase("اسم", "المريض")).toBe(true);
    // Trailing bidi marks and punctuation are normalised away by
    // normalizeArabic, so the same pattern covers wrapped variants.
    const LRM = "\u200E";
    expect(isArabicNamePhrase(`اسم${LRM}`, `المريض${LRM}`)).toBe(true);
  });
});

describe("detectNameZones — French", () => {
  it("detects a 'Nom' label and returns one zone", () => {
    const words = [
      word("Nom", 100, 200, 220, 260),
      word("Benali", 240, 200, 400, 260), // the actual name value (not matched)
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    // Zone is a full-width horizontal band around the label's y.
    expect(zones[0]!.y0).toBeLessThanOrEqual(200);
    expect(zones[0]!.h).toBeGreaterThan(0);
    expect(zones[0]!.source).toContain("FR:");
  });

  it("detects OCR typos like 'norn' and 'prenon'", () => {
    const words = [
      word("norn", 100, 200, 200, 250),
      word("prenon", 100, 300, 240, 350),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones.length).toBeGreaterThanOrEqual(2);
  });

  it("detects 'Prénom' and synthesizes a 'Nom' box above it", () => {
    // Only Prénom is present; Nom label missing. The recovery should add a
    // synthetic Nom zone one line above Prénom.
    const words = [word("Prénom", 100, 400, 260, 450)];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones.length).toBeGreaterThanOrEqual(1);
    // The synthetic zone should sit above the Prénom label's y0=400.
    const synthAbove = zones.find((z) => z.y0 < 400);
    expect(synthAbove).toBeDefined();
  });

  it("does NOT synthesize a Nom box that would extend above the image", () => {
    // Prénom near the top edge → recovery must skip, leaving only the one zone.
    const words = [word("Prénom", 100, 10, 260, 60)];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
  });

  it("detects the 'patient' header (bilingual templates)", () => {
    // Many Algerian templates print "Patient" (FR/EN) as the column header
    // where the name is written, instead of / alongside "Nom".
    const words = [
      word("Patient", 100, 200, 260, 250),
      word("Benali", 280, 200, 420, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("FR:");
  });

  it("detects 'Nom du malade' merged into a single token (dotted-line form)", () => {
    // Regression: dotted-line form fields cause Tesseract to merge the label
    // with the dot leaders into a single compound token like "nomdumalade:..."
    // instead of returning "Nom" alone. The pattern must recover this case.
    const words = [
      word("Nom du malade : .............", 100, 200, 500, 250),
      word("Mohamed BEN MOHAMED", 520, 200, 800, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("FR:");
  });

  it("detects various OCR-fused forms of 'Nom du malade'", () => {
    // Different Tesseract outputs from the same printed label: colon glued,
    // dots glued, no trailing garbage.
    for (const raw of ["Nom du malade", "Nom du malade :", "nomdumalade:"]) {
      const zones = detectNameZones([word(raw, 100, 200, 400, 250)], IMG_W, IMG_H);
      expect(zones).toHaveLength(1);
      expect(zones[0]!.source).toContain("FR:");
    }
  });

  it("detects 'Nom du patient' merged into a single token", () => {
    // Some templates use "Nom du patient" instead of "Nom du malade".
    const words = [
      word("Nom du patient :", 100, 200, 400, 250),
      word("Sara", 420, 200, 520, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("FR:");
  });

  it("detects standalone 'malade' token from OCR (Tesseract drops 'Nom du')", () => {
    // Real regression: on this prescription Tesseract dropped the "Nom du"
    // prefix entirely and only returned "‎malade!‏" (bidi-wrapped with
    // trailing punctuation). normalize() produces "malade".
    const words = [
      word("‎malade!‏", 174, 539, 414, 564),
      word("Mohamed", 302, 524, 413, 548),
      word("BEN", 423, 525, 464, 542),
      word("MOHAMED", 475, 525, 599, 542),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("FR:");
  });
});

describe("detectNameZones — Arabic", () => {
  it("detects a single-token Arabic label", () => {
    const words = [
      word("الاسم", 600, 200, 760, 250),
      word("محمد", 780, 200, 900, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("AR:");
  });

  it("merges a two-token Arabic phrase into one zone", () => {
    const words = [
      word("الاسم", 600, 200, 760, 250),
      word("واللقب", 770, 200, 920, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
  });

  it("does not merge a phrase when the tokens are on different lines", () => {
    const words = [
      word("الاسم", 600, 200, 760, 250),
      word("واللقب", 600, 600, 760, 650), // far below — different line
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    // الاسم is still matched as a single-token label; واللقب alone is not a label.
    expect(zones).toHaveLength(1);
  });

  it("detects the patient synonyms المريض / مريض", () => {
    const wordsPatient = [
      word("المريض", 600, 200, 760, 250),
      word("محمد", 780, 200, 900, 250),
    ];
    expect(detectNameZones(wordsPatient, IMG_W, IMG_H)).toHaveLength(1);

    const wordsBare = [word("مريض", 600, 200, 760, 250)];
    expect(detectNameZones(wordsBare, IMG_W, IMG_H)).toHaveLength(1);
  });

  it("detects the hamza-spelling variants الإسم / إسم", () => {
    const wordsArticle = [word("الإسم", 600, 200, 760, 250)];
    expect(detectNameZones(wordsArticle, IMG_W, IMG_H)).toHaveLength(1);

    const wordsBare = [word("إسم", 600, 200, 760, 250)];
    expect(detectNameZones(wordsBare, IMG_W, IMG_H)).toHaveLength(1);
  });

  it("detects the multi-word label اسم المريض as a single zone", () => {
    // Regression: the user's real prescription had the printed label
    // "اسم المريض :" with the patient name on the same row. Tesseract
    // returns the label as a single OCR token ("اسم المريض" or with a
    // trailing colon). detectNameZones must return one zone covering the
    // row so the auto-detected banner (not the manual-mode banner) shows.
    const words = [
      word("اسم المريض :", 600, 200, 760, 250),
      word("Domi Hizia", 780, 200, 900, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("AR:");
  });

  it("detects اسم + المريض as a single zone when Tesseract splits the pair", () => {
    // Tesseract sometimes emits the two words of "اسم المريض" as separate
    // tokens. The phrase-handler path must merge them into one zone so the
    // full row is redacted.
    const words = [
      word("اسم", 600, 200, 680, 250),
      word("المريض", 690, 200, 800, 250),
      word("Domi Hizia", 820, 200, 940, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("AR:");
  });

  it("redacts on the bare label إسم : alone (no المريض required)", () => {
    // Some Algerian templates print the field as just "إسم :" (or "اسم :")
    // with the patient name after the colon, WITHOUT the trailing المريض.
    // The bare label alone is enough to trigger a redaction zone — the
    // system must not require the full "إسم المريض" compound. The
    // redaction zone is drawn as a horizontal band around the label's y,
    // with VPAD=5.0 line-heights of padding so it also covers the value
    // written to the right of the colon (the patient name).
    const words = [
      word("إسم :", 100, 200, 200, 250),
      word("Benali", 220, 200, 380, 250),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("AR:");
    // The band must sit around the label's y (200) and extend below it
    // far enough to cover the value row, not stay tight to the label.
    expect(zones[0]!.y0).toBeLessThan(250);
    expect(zones[0]!.h).toBeGreaterThan(50);
  });

  it("redacts on the bare label اسم : alone (no المريض required)", () => {
    // Same as above but the no-hamza spelling. The bare اسم token has
    // always been in the regex; this test pins the behavior end-to-end so
    // it can't regress.
    const words = [
      word("اسم :", 100, 300, 200, 350),
      word("Benali", 220, 300, 380, 350),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(1);
    expect(zones[0]!.source).toContain("AR:");
  });
});

describe("detectNameZones — no match", () => {
  it("returns empty when no name label is present (privacy gate)", () => {
    const words = [
      word("Amoxicilline", 100, 200, 400, 250),
      word("500mg", 100, 300, 240, 350),
      word("Date", 100, 500, 240, 550),
    ];
    const zones = detectNameZones(words, IMG_W, IMG_H);
    expect(zones).toHaveLength(0);
  });

  it("returns empty for an empty word list", () => {
    expect(detectNameZones([], IMG_W, IMG_H)).toHaveLength(0);
  });

  it("uses half VPAD on phone-camera photos (longest edge > 3000)", () => {
    // Phone-camera prescription shots are typically 4032×3024 or larger;
    // flatbed scans are 1200–2400. detectNameZones halves VPAD on phone
    // so the redaction band doesn't over-redact the tighter label-to-value
    // gap in a phone-captured image.
    const words = [word("Nom :", 100, 200, 200, 250)];
    // Desktop dimensions (the existing IMG_W/IMG_H = 1000×1400) — full
    // VPAD 1.5. Label h = 50 → ext = 75 → zone h = 50 + 2*75 = 200.
    const desktopZones = detectNameZones(words, IMG_W, IMG_H);
    expect(desktopZones).toHaveLength(1);
    expect(desktopZones[0]!.h).toBe(200);
    // Phone dimensions (4032×3024 — exceeds PHONE_MIN_EDGE_PX=3000).
    // VPAD becomes 0.75. Label h = 50 → ext = 37.5 → zone h = 50 + 75 = 125.
    const phoneZones = detectNameZones(words, 4032, 3024);
    expect(phoneZones).toHaveLength(1);
    expect(phoneZones[0]!.h).toBe(125);
    // And the boundary: exactly 3000 on the long edge is treated as
    // desktop (the threshold is `> 3000`, not `>= 3000`).
    const boundaryZones = detectNameZones(words, 3000, 2000);
    expect(boundaryZones).toHaveLength(1);
    expect(boundaryZones[0]!.h).toBe(200);
  });
});

describe("redactToBlob — output format and sizing", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("outputs JPEG by default with quality 0.85", async () => {
    const calls = installCanvasMock();
    const result = await redactToBlob(fakeImage(800, 600), []);
    expect(result).not.toBeNull();
    expect(result!.mime).toBe("image/jpeg");
    expect(calls.toBlobArgs[0]!.mime).toBe("image/jpeg");
    expect(calls.toBlobArgs[0]!.quality).toBeCloseTo(0.85);
  });

  it("downscales images exceeding maxDim (aspect-locked)", async () => {
    const calls = installCanvasMock();
    // 4000×3000 source with maxDim=2048 → scale = 2048/4000 = 0.512.
    // Output canvas must be 2048×1536.
    const result = await redactToBlob(fakeImage(4000, 3000), [], {
      maxDim: 2048,
    });
    expect(result).not.toBeNull();
    expect(result!.width).toBe(2048);
    expect(result!.height).toBe(1536);
    // The canvas was sized to the downscale, not the natural size.
    expect(calls.width).toBe(2048);
    expect(calls.height).toBe(1536);
  });

  it("keeps small images at native resolution (no upscaling)", async () => {
    const calls = installCanvasMock();
    const result = await redactToBlob(fakeImage(800, 600), [], {
      maxDim: 2048,
    });
    expect(result).not.toBeNull();
    expect(result!.width).toBe(800);
    expect(result!.height).toBe(600);
    expect(calls.width).toBe(800);
    expect(calls.height).toBe(600);
  });

  it("scales redaction zone coordinates by the same downscale factor", async () => {
    const calls = installCanvasMock();
    // 4000×3000 source, single zone at y0=1000, h=100 (10% down the image).
    // With maxDim=2048, scale=0.512 → output zone should be at y0≈512, h≈51.
    const zones: RedactionZone[] = [{ y0: 1000, h: 100, source: "FR:Test" }];
    const result = await redactToBlob(fakeImage(4000, 3000), zones, {
      maxDim: 2048,
    });
    expect(result).not.toBeNull();
    expect(result!.width).toBe(2048);
    // The black redaction band must be at the *scaled* y-position, not the
    // original 1000, otherwise the band would land on the wrong pixels
    // after the canvas was rendered at half resolution.
    const black = calls.fillRects.find((r) => r.h < 1000); // not the white bg
    expect(black).toBeDefined();
    expect(black!.x).toBe(0);
    expect(black!.w).toBe(2048); // full output width
    expect(black!.y).toBe(512); // 1000 * 0.512
    expect(black!.h).toBe(51); // 100 * 0.512
  });

  it("uses a PNG mime when the caller asks for one (still lossless)", async () => {
    const calls = installCanvasMock();
    const result = await redactToBlob(fakeImage(800, 600), [], {
      mime: "image/png",
    });
    expect(result).not.toBeNull();
    expect(result!.mime).toBe("image/png");
    expect(calls.toBlobArgs[0]!.mime).toBe("image/png");
  });

  it("fits a 12MP phone photo under MAX_IMAGE_BYTES (the bug it fixes)", async () => {
    // Simulate the user's exact case: a 12MP (4032×3024) JPEG of a
    // prescription. The default 2048px cap + 0.85 quality should produce
    // a result well under the 10 MB upload cap (and in practice ~500 KB).
    // We can't make jsdom emit a real 500 KB JPEG, so the assertion is on
    // the OUTPUT DIMENSIONS (which is what drives the file size) plus a
    // sanity check on the simulated blob.
    const calls = installCanvasMock({ blobSizeBytes: 500_000 });
    const result = await redactToBlob(fakeImage(4032, 3024), []);
    expect(result).not.toBeNull();
    // 4032 / 2048 = 1.96875 → scale 0.5079 → output 2048 × 1536.
    expect(result!.width).toBe(2048);
    expect(result!.height).toBe(1536);
    // The simulated blob (500 KB) is under the 10 MB cap, so a
    // representative JPEG will pass the cap.
    expect(result!.blob.size).toBeLessThan(MAX_IMAGE_BYTES);
    // Sanity: the canvas was actually created and configured.
    expect(calls.createCount).toBe(1);
    expect(calls.drawImageArgs.length).toBe(1);
  });
});
