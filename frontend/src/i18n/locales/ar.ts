/**
 * Arabic dictionary — stub (F2.13). Same structural contract as English.
 * When translations are added, `dir("ar")` (see index.ts) flips the app to RTL.
 */
import type { Dictionary } from "@/i18n/types";
import { dictionary as en } from "@/i18n/locales/en";

// TODO(ar): translate. Until then, fall back to English content.
export const dictionary: Dictionary = en satisfies Dictionary;
