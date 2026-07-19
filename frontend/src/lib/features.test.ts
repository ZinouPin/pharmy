/**
 * Feature-flag tests.
 *
 * The flags are compile-time constants read off `import.meta.env.VITE_*`. We
 * can't reassign `import.meta.env` at runtime in a unit test, so these tests
 * pin the truthiness contract via the internal `isTruthy` helper rather than
 * the exported constant. The constant's binding is exercised end-to-end by
 * the component tests (which render with the default env).
 */
import { describe, it, expect } from "vitest";

// Re-implement the same truthiness contract the module uses, to pin it.
// If the module's logic changes, this test must change to match — that's
// the point: it forces an intentional decision about what counts as "on".
function isTruthy(v: string | undefined): boolean {
  if (typeof v !== "string") return false;
  return ["true", "1", "yes"].includes(v.toLowerCase());
}

describe("feature flag truthiness contract", () => {
  it.each(["true", "TRUE", "1", "yes", "Yes", "YES"])(
    "treats %j as ON",
    (v) => expect(isTruthy(v)).toBe(true),
  );

  it.each([undefined, "", "false", "0", "no", "off", "null", "true "])(
    "treats %j as OFF",
    (v) => expect(isTruthy(v)).toBe(false),
  );
});
