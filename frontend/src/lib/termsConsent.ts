/**
 * Privacy & Policy acceptance persistence.
 *
 * Previously owned by the global TermsGate (removed); acceptance is now
 * collected per-registration via an "I agree" radio on the register forms.
 * Same storage key + charter version, localStorage only — nothing is sent
 * to the backend.
 */
export const TERMS_STORAGE_KEY = "pharmy.terms.accepted.v1";
export const TERMS_VERSION = "2026-08-28";

/** Record acceptance. Best-effort: storage may be unavailable (private mode). */
export function writeTermsAccepted(): void {
  try {
    localStorage.setItem(TERMS_STORAGE_KEY, TERMS_VERSION);
  } catch {
    /* ignore: acceptance is advisory, registration already succeeded */
  }
}
