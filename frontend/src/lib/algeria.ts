/** Wilaya metadata + helpers.
 *
 * The wilayas come from the backend's `/meta/wilayas` endpoint (a single
 * source of truth maintained in `backend/app/core/algeria.py`). We cache
 * the list in `sessionStorage` so the multi-select opens instantly on
 * subsequent loads within the same browser session.
 */
import { useEffect, useState } from "react";

import { metaApi } from "@/api/meta";

export interface Wilaya {
  code: string;
  name_fr: string;
  region: number;
}

// Cache version — bump when the canonical list changes shape (e.g. the ASCII
// wilaya-name migration). Old payloads under the previous key are evicted on
// read by `readCache`, and a fresh fetch repopulates the new key.
const STORAGE_KEY = "pharmy.wilayas.v2";
const PREVIOUS_CACHE_KEYS = ["mychifa.wilayas.v2", "mychifa.wilayas.v1"];
const TTL_MS = 24 * 60 * 60 * 1000; // 24h, mirrors the server Cache-Control

interface CachedPayload {
  items: Wilaya[];
  fetchedAt: number;
}

function readCache(): Wilaya[] | null {
  if (typeof window === "undefined") return null;
  try {
    // Evict any payload left over from a previous cache version so it doesn't
    // linger in users' sessionStorage forever. Bumping STORAGE_KEY (e.g. v1 →
    // v2) is how we force a refresh when the canonical list changes shape —
    // e.g. the ASCII wilaya-name migration — because the TTL alone (24h) is
    // too coarse to catch a content change.
    for (const key of PREVIOUS_CACHE_KEYS) {
      window.sessionStorage.removeItem(key);
    }
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPayload;
    if (Date.now() - parsed.fetchedAt > TTL_MS) return null;
    return parsed.items;
  } catch {
    return null;
  }
}

function writeCache(items: Wilaya[]): void {
  if (typeof window === "undefined") return;
  try {
    const payload: CachedPayload = { items, fetchedAt: Date.now() };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // sessionStorage might be disabled (private mode); fall through.
  }
}

/** Hook: load the wilaya list once and cache it for the session. */
export function useWilayas(): { wilayas: Wilaya[]; isLoading: boolean; error: Error | null } {
  const cached = readCache();
  const [wilayas, setWilayas] = useState<Wilaya[]>(cached ?? []);
  const [isLoading, setIsLoading] = useState<boolean>(cached === null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (cached !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await metaApi.listWilayas();
        if (cancelled) return;
        writeCache(items);
        setWilayas(items);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { wilayas, isLoading, error };
}

/** Look up a wilaya by code; returns the canonical object or undefined. */
export function findWilaya(wilayas: Wilaya[], code: string): Wilaya | undefined {
  return wilayas.find((w) => w.code === code);
}

/** Format a list of wilaya codes as a comma-separated display string. */
export function formatWilayaCodes(wilayas: Wilaya[], codes: string[]): string {
  if (codes.length === 0) return "—";
  return codes
    .map((c) => findWilaya(wilayas, c)?.name_fr ?? c)
    .join(", ");
}

/** Validate that every code is a known wilaya; returns the bad codes. */
export function findUnknownCodes(wilayas: Wilaya[], codes: string[]): string[] {
  const known = new Set(wilayas.map((w) => w.code));
  return codes.filter((c) => !known.has(c));
}
