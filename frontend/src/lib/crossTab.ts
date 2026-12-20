/**
 * Cross-tab invalidation bus (F2.10 follow-up).
 *
 * Lets every open tab of the same origin learn about React Query cache
 * invalidations performed in any other tab. Solves the
 *  - "I accepted on the patient side but my pharmacist tab still shows stale data" problem
 *  - AND "I created a request as patient, opened the pharmacist tab later, and the feed
 *    doesn't show the request until I refresh" problem
 *
 * Design:
 *   - Transport:  a single shared `BroadcastChannel` (per origin, in-memory
 *                 only, no disk writes, no auth data carried) — for live tabs.
 *   - Replay:     the latest message is also stashed to localStorage so a tab
 *                 that mounts AFTER `bus.emit` (e.g. patient posted, then
 *                 pharmacist opened) can replay it on boot. The `storage` event
 *                 is used as the fallback transport (it fires across tabs
 *                 that read the slot before/after the write).
 *   - Messages:   a discriminated union starting with `{ type: "invalidate",
 *                 keys: readonly unknown[][], seq: number, ts: number }`. The
 *                 monotonic `seq` lets a mount-time reader skip stale entries
 *                 it has already seen.
 *   - Loop-free:  senders do not filter on self; receivers never re-emit.
 *                 The bus is acyclic by construction.
 *   - Best-effort: if `BroadcastChannel` is unavailable, the localStorage
 *                 replay channel still works. If both are unavailable,
 *                 `bus.emit` becomes a no-op and the app degrades to its
 *                 previous behaviour (refetch-on-focus only).
 *
 * Kept tiny on purpose: this is a primitive, not a feature. Any business
 * logic (which keys to invalidate, when) stays in the calling hooks.
 */
import { useEffect } from "react";
import type { QueryClient } from "@tanstack/react-query";

export const CHANNEL_NAME = "pharmy";

/** localStorage slot that holds the most recent emission (used for replay). */
export const REPLAY_STORAGE_KEY = "pharmy:crosstab:last";

/**
 * Messages supported on the cross-tab bus. The wire format is intentionally
 * minimal so we don't accidentally leak query payloads — keys describe WHAT
 * to invalidate, not the data itself.
 *
 * `seq` is a per-origin monotonic counter; `ts` is the emit epoch (ms). The
 * receiver uses `seq` to skip stale replays of messages it has already
 * processed this session (we record the highest seq we've applied).
 */
export interface CrossTabMessage {
  readonly type: "invalidate";
  readonly keys: readonly (readonly unknown[])[];
  readonly seq: number;
  readonly ts: number;
}

/* ---------------------------------------------------------- channel singleton */

/**
 * Lazily-created, module-scoped `BroadcastChannel` shared by every consumer
 * in this tab. Returns `null` when the runtime has no `BroadcastChannel`
 * global (very old browsers / some SSR contexts) so the rest of the code can
 * degrade gracefully.
 */
let cached: BroadcastChannel | null | undefined;

export function getChannel(): BroadcastChannel | null {
  if (cached !== undefined) return cached;
  if (typeof BroadcastChannel === "undefined") {
    cached = null;
    return null;
  }
  cached = new BroadcastChannel(CHANNEL_NAME);
  return cached;
}

/**
 * Test seam: tests inject a stub `BroadcastChannel` via `vi.stubGlobal` and
 * we read it through here. Production callers never touch this.
 */
export function __resetChannelForTests(): void {
  cached = undefined;
  // Reset the replay bookkeeping so each test starts with a fresh watermark.
  lastAppliedSeq = 0;
  nextSeq = 1;
  // Also clear the persisted slot so tests don't see prior runs' replays.
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(REPLAY_STORAGE_KEY);
    } catch {
      // Storage disabled — fine.
    }
  }
}

/* ----------------------------------------------------- seq / replay bookkeeping */

/**
 * Per-tab monotonic counter we stamp on outgoing messages. Starts > 0 so a
 * fresh tab (seq=0) reading the replay slot sees a real diff.
 */
let nextSeq = 1;

/** Highest seq we've already applied in *this* tab (used to skip stale replays). */
let lastAppliedSeq = 0;

/** Read the seq of the most recent message persisted by ANY tab, or 0. */
function readReplaySeq(): number {
  if (typeof localStorage === "undefined") return 0;
  const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as { seq?: unknown };
    return typeof parsed.seq === "number" && parsed.seq > 0 ? parsed.seq : 0;
  } catch {
    return 0;
  }
}

/**
 * Write the latest emission to localStorage so any tab that mounts later
 * (or refreshes) can read it on boot via `applyPersistedReplay()`. Best-effort:
 * quota errors, disabled storage, sandboxed iframes → swallow silently so the
 * live `BroadcastChannel` path keeps working.
 */
function writeReplay(message: CrossTabMessage): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(message));
  } catch {
    // Storage full / disabled / sandbox — the live channel is the fallback.
  }
}

/**
 * Read the latest persisted message (if any) and apply it via `apply`,
 * skipping if its seq is <= what we've already applied this session.
 *
 * `apply` is the same callback the live channel listener uses, so the
 * semantics are identical regardless of how the message arrived.
 */
export function applyPersistedReplay(
  apply: (message: CrossTabMessage) => void,
): void {
  // Seed our `lastAppliedSeq` so we don't replay anything we've already seen
  // through the live channel this session. We snapshot the watermark FIRST
  // and restore it after `apply` — otherwise `apply` (which checks the same
  // watermark to dedup live-channel replays) would erroneously think the
  // persisted message has already been delivered.
  const persistedSeq = readReplaySeq();
  if (persistedSeq > lastAppliedSeq) {
    const watermarkBefore = lastAppliedSeq;
    // Pretend we've never seen anything so `apply` doesn't skip the very
    // message we're about to dispatch.
    lastAppliedSeq = 0;
    try {
      if (typeof localStorage === "undefined") return;
      const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as CrossTabMessage;
      if (
        parsed &&
        parsed.type === "invalidate" &&
        typeof parsed.seq === "number" &&
        parsed.seq > 0
      ) {
        apply(parsed);
      }
    } catch {
      // corrupt slot — ignored; next emit will overwrite it.
    } finally {
      // Restore the watermark — `apply` will have bumped it to `parsed.seq`,
      // which is correct (we just delivered that seq), so we use max() to
      // make sure we don't roll back a forward-progress bump.
      lastAppliedSeq = Math.max(watermarkBefore, lastAppliedSeq);
    }
  } else {
    // Already applied; just keep our watermark honest.
    lastAppliedSeq = Math.max(lastAppliedSeq, persistedSeq);
  }
}

/* ------------------------------------------------------------- public API */

/**
 * Broadcast an invalidation hint. Accepts one or many query keys (each a
 * tuple as produced by the `keys` factory).
 *
 * Example:
 *   bus.emit([keys.requests.all, keys.notifications.unreadCount()]);
 *   bus.emit(keys.responses.pharmacistHistory()); // single key, also fine
 *
 * The argument is normalised to a single array so the wire format stays
 * uniform. If the runtime has no `BroadcastChannel` AND no localStorage,
 * the call is a no-op (the app degrades to refetch-on-focus).
 */
export const bus = {
  emit(keys: readonly unknown[] | readonly (readonly unknown[])[]): void {
    const normalised = (Array.isArray(keys[0])
      ? keys
      : [keys]) as readonly (readonly unknown[])[];
    const seq = nextSeq++;
    const message: CrossTabMessage = {
      type: "invalidate",
      keys: normalised,
      seq,
      ts: Date.now(),
    };
    // Persist FIRST so a tab that hasn't even opened yet can replay on boot.
    // We write to localStorage on every emit (cheap; budget = 1 string).
    writeReplay(message);
    // Then fan out to live tabs.
    const channel = getChannel();
    if (!channel) return;
    try {
      channel.postMessage(message);
    } catch {
      // Channel closed mid-emit; persisted slot still applies.
    }
  },
};

/**
 * Subscribe to incoming bus messages and translate each into a React Query
 * `invalidateQueries`. Mount exactly ONCE per `QueryClient` (typically at the
 * app root, sibling of `<QueryClientProvider>`).
 *
 * Listeners do not re-emit, so there's no recursive ping-pong — invalidation
 * is a terminal action as far as the bus is concerned.
 *
 * On mount we ALSO drain the latest persisted message, so a tab that opened
 * AFTER `bus.emit` ran still catches up without a manual refresh.
 */
export function useCrossTabInvalidator(queryClient?: QueryClient): void {
  // Lazy `useQueryClient` so this hook can be called from any child of
  // <QueryClientProvider> without a prop.
  const resolvedClient = queryClient;

  useEffect(() => {
    const target = resolvedClient;

    const apply = (data: CrossTabMessage) => {
      // Skip if this seq is already applied (e.g. we got it twice via the
      // live channel AND the storage event for the same write).
      if (data.seq <= lastAppliedSeq) return;
      lastAppliedSeq = data.seq;
      if (!target) return;
      // `invalidateQueries` is fire-and-forget; we don't await. Multiple
      // keys at once are passed as separate calls so each scoped refetch
      // runs independently (cheaper if some keys are stale and others are
      // disabled — TanStack Query handles the rest).
      //
      // Every key the bus emits is designed to be a PREFIX in spirit
      // (e.g. `keys.requests.all` is `["requests"]` and must cascade to
      // mine / history / detail / responses on the sibling tab; bare
      // exact-match keys like `keys.notifications.unreadCount()` have no
      // children so prefix-match is a no-op for them). React Query v5
      // defaults `invalidateQueries` to `exact: true`, which would match
      // NO query for the prefix keys. We pass `exact: false` so prefix
      // keys cascade; exact keys behave identically (no children to match).
      for (const key of data.keys) {
        void target.invalidateQueries({ queryKey: key as unknown[], exact: false });
      }
    };

    // 1) Drain the persisted slot so tabs that mounted after the LAST emit
    //    still pick up the work without a manual refresh.
    applyPersistedReplay(apply);

    // 2) Live cross-tab feed.
    const channel = getChannel();
    let unsubscribe: (() => void) | undefined;
    if (channel) {
      const handler = (event: MessageEvent<CrossTabMessage>) => {
        const data = event.data;
        if (!data || data.type !== "invalidate") return;
        apply(data);
      };
      channel.addEventListener("message", handler);
      unsubscribe = () => {
        channel.removeEventListener("message", handler);
      };
    }

    // 3) Same-origin `storage` event as a final fallback (covers browsers
    //    or contexts where `BroadcastChannel` was unavailable but localStorage
    //    still works; will be a no-op in normal browsers since the live
    //    channel already delivered).
    let storageHandler:
      | ((event: StorageEvent) => void)
      | undefined;
    if (typeof window !== "undefined") {
      storageHandler = (event: StorageEvent) => {
        if (event.key !== REPLAY_STORAGE_KEY || !event.newValue) return;
        try {
          const parsed = JSON.parse(event.newValue) as CrossTabMessage;
          if (
            parsed &&
            parsed.type === "invalidate" &&
            typeof parsed.seq === "number"
          ) {
            apply(parsed);
          }
        } catch {
          // Ignore malformed slot.
        }
      };
      window.addEventListener("storage", storageHandler);
    }

    return () => {
      unsubscribe?.();
      if (storageHandler && typeof window !== "undefined") {
        window.removeEventListener("storage", storageHandler);
      }
    };
  }, [resolvedClient]);
}
