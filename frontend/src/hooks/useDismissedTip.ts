import { useCallback, useEffect, useState } from "react";

/**
 * useDismissedTip (F2.11) — tracks whether a first-run onboarding tip has been
 * dismissed. Persisted in localStorage (this is a cosmetic UI preference, not
 * sensitive auth data, so localStorage is the right store; the auth token
 * stays in sessionStorage as required by F1.5).
 *
 * The dismissal is keyed by id, so updating the tip (new copy) just needs a
 * new id to resurface it once.
 */
const PREFIX = "pharmy.tip.";

function read(id: string): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(PREFIX + id) === "1";
}

function write(id: string, dismissed: boolean): void {
  if (typeof localStorage === "undefined") return;
  if (dismissed) localStorage.setItem(PREFIX + id, "1");
  else localStorage.removeItem(PREFIX + id);
}

export function useDismissedTip(id: string): {
  dismissed: boolean;
  dismiss: () => void;
  reset: () => void;
} {
  const [dismissed, setDismissed] = useState<boolean>(() => read(id));

  // Re-check if the id changes.
  useEffect(() => {
    setDismissed(read(id));
  }, [id]);

  const dismiss = useCallback(() => {
    write(id, true);
    setDismissed(true);
  }, [id]);

  const reset = useCallback(() => {
    write(id, false);
    setDismissed(false);
  }, [id]);

  return { dismissed, dismiss, reset };
}
