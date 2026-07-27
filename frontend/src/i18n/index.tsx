/**
 * i18n foundation (F2.13).
 *
 * A deliberately minimal message system: typed `t()` lookup over a nested
 * dictionary, with a provider/hook so the active locale can change without
 * touching call sites. English ships now; `fr` and `ar` are stubbed so the
 * structure is in place — only the dictionaries need filling later.
 *
 * Keys are dot-paths (e.g. "auth.login.title"). Interpolation uses {name}
 * or {{name}} placeholders: t("auth.lockout.message", { minutes: 4 }).
 *
 * No external library is introduced (per F2 constraints). When volume grows,
 * this can be swapped for react-intl/icu behind the same `t()` signature.
 *
 * Locale is persisted to localStorage under "pharmy.locale.v1" and restored
 * on mount. Switching locale updates <html lang> and <html dir> immediately
 * so the no-flash bootstrap in index.html is respected on first paint.
 */
import {
  createContext,
  useContext,
  useMemo,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { dictionary as en } from "@/i18n/locales/en";
import { dictionary as fr } from "@/i18n/locales/fr";
import { dictionary as ar } from "@/i18n/locales/ar";
import type { Dictionary } from "@/i18n/types";

export type Locale = "en" | "fr" | "ar";

const DICTIONARIES: Record<Locale, Dictionary> = { en, fr, ar };

export const DEFAULT_LOCALE: Locale = "en";

// Must match the key used by the no-flash bootstrap in index.html.
const STORAGE_KEY = "pharmy.locale.v1";

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "en" || stored === "fr" || stored === "ar") return stored;
  } catch {
    /* localStorage may be unavailable (private mode) — use default. */
  }
  return DEFAULT_LOCALE;
}

function persistLocale(locale: Locale): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* localStorage may be full or unavailable — silently ignore. */
  }
}

/** Resolve a dotted key against a dictionary object. */
function lookup(dict: Dictionary, key: string): unknown {
  const parts = key.split(".");
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === "object" && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

/**
 * Replace {placeholder} and {{placeholder}} tokens in a string with values
 * from params. Double-brace tokens are matched first so they take precedence.
 */
function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  // Match {{key}} first (longer), then {key}.
  let result = template.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    name in params ? String(params[name]) : `{{${name}}}`,
  );
  result = result.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in params ? String(params[name]) : `{${name}}`,
  );
  return result;
}

/** Apply <html lang> and <html dir> side effects for the given locale. */
function applyHtmlLocale(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /** Translate a dot-path key with optional interpolation params. */
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Text direction for the active locale. */
  dir: "ltr" | "rtl";
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next);
      persistLocale(next);
      applyHtmlLocale(next);
    },
    [],
  );

  // Sync <html> attributes on mount (in case the no-flash bootstrap read a
  // different value or the html itself was replaced — e.g. in tests).
  useEffect(() => {
    applyHtmlLocale(locale);
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => {
    const dict = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
    return {
      locale,
      setLocale,
      dir: locale === "ar" ? "rtl" : "ltr",
      t: (key, params) => {
        const raw = lookup(dict, key);
        if (typeof raw === "string") return interpolate(raw, params);
        // Fallback to English if missing in the active locale, then to the key.
        const fallback = lookup(DICTIONARIES[DEFAULT_LOCALE], key);
        if (typeof fallback === "string") return interpolate(fallback, params);
        return key;
      },
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>.");
  }
  return ctx;
}

/**
 * Translate outside React (e.g. in the axios interceptors). Uses the default
 * locale. Prefer useI18n().t() inside components for live-locale reactivity.
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const raw = lookup(DICTIONARIES[DEFAULT_LOCALE], key);
  if (typeof raw === "string") return interpolate(raw, params);
  return key;
}

export const dir = (locale: Locale): "ltr" | "rtl" => (locale === "ar" ? "rtl" : "ltr");
