/**
 * Feature flags.
 *
 * Each flag is a compile-time constant read off `import.meta.env.VITE_*`. The
 * convention mirrors the backend `*_ENABLED` pattern: a flag is OFF unless the
 * matching env var is present AND truthy. Truthy values: `"true"`, `"1"`,
 * `"yes"` (case-insensitive). Anything else (including the unset/undefined
 * default) is treated as OFF.
 *
 * Add a flag here when you need to hide a not-yet-released feature behind a
 * single switch. The matching backend toggle lives in `app/core/config.py`.
 */
type Truthy = "true" | "1" | "yes";

function isTruthy(v: string | undefined): boolean {
  return typeof v === "string" && (v.toLowerCase() as Truthy) in truthySet;
}
const truthySet = new Set<Truthy>(["true", "1", "yes"]);

/**
 * Patient "extend request by 24h" feature.
 *
 * OFF by default. When off, the extend button / confirm dialog / expired-state
 * hint are all hidden, and the state machine never advertises the "extend"
 * action. The backend route (`POST /requests/{id}/extend`) is independently
 * gated by `EXTEND_REQUEST_ENABLED` and 404s when off — so enabling the flag
 * here without the backend gives a 404 on click, and enabling the backend
 * without the flag leaves the UI hidden. Flip BOTH to release.
 */
export const extendRequestEnabled: boolean = isTruthy(
  import.meta.env.VITE_FEATURE_EXTEND_REQUEST,
);
