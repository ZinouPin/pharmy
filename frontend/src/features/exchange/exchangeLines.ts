/** Multi-line exchange helpers (no component exports — keeps fast-refresh lint clean). */

export interface LineDraft {
  key: number;
  medCode: string;
  medName: string;
  search: string;
  qty: string;
  ppb: string;
  tp: string;
  lot: string;
  exp: string;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Effective line total: typed total wins, else quantity × price, else 0. */
export function lineTotal(l: Pick<LineDraft, "qty" | "ppb" | "tp">): number {
  if (l.tp.trim() !== "" && Number.isFinite(Number(l.tp))) return Number(l.tp);
  const q = Number(l.qty);
  const p = Number(l.ppb);
  if (l.ppb.trim() !== "" && Number.isFinite(q) && Number.isFinite(p)) return round2(q * p);
  return 0;
}
