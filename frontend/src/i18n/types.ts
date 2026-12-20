/**
 * i18n dictionary shape. Deeply nested objects of strings; a key's dot-path is
 * its lookup id. This type is shared across locales so missing keys are caught
 * at compile time when a locale dictionary is authored.
 *
 * NOTE: a fully strict per-locale dictionary type would bloat the stubs; we
 * type the source of truth (en) and let fr/ar reuse it. That keeps the F2.13
 * "structure for en/fr/ar" goal lightweight while remaining type-safe for the
 * English content that actually ships.
 */
import type { dictionary } from "@/i18n/locales/en";

export type Dictionary = typeof dictionary;
