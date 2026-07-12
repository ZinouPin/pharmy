/**
 * French dictionary — stub (F2.13). Structurally identical to English; replace
 * the values with translations when ready. The `satisfies Dictionary` check
 * ensures every key exists, so filling fr later won't drift from en.
 */
import type { Dictionary } from "@/i18n/types";
import { dictionary as en } from "@/i18n/locales/en";

// TODO(fr): translate. Until then, fall back to English content.
export const dictionary: Dictionary = en satisfies Dictionary;
