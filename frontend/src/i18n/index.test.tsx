/**
 * i18n module tests.
 *
 * These test the lookup/interpolation/fallback logic directly and the
 * provider-level behaviour (persistence, html side effects).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, render, type RenderHookResult } from "@testing-library/react";
import {
  I18nProvider,
  useI18n,
  t as staticT,
  DEFAULT_LOCALE,
  type I18nContextValue,
} from "@/i18n";

const STORAGE_KEY = "pharmy.locale.v1";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

function setup(): RenderHookResult<I18nContextValue, unknown> {
  return renderHook(() => useI18n(), { wrapper: I18nProvider });
}

describe("I18nProvider", () => {
  it("provides a default locale of 'en'", () => {
    const { result } = setup();
    expect(result.current.locale).toBe("en");
  });

  it("reads persisted locale from localStorage on mount", () => {
    localStorage.setItem(STORAGE_KEY, "ar");
    const { result } = setup();
    expect(result.current.locale).toBe("ar");
  });

  it("falls back to default when localStorage has an unknown value", () => {
    localStorage.setItem(STORAGE_KEY, "de");
    const { result } = setup();
    expect(result.current.locale).toBe(DEFAULT_LOCALE);
  });

  it("falls back to default when localStorage is empty", () => {
    const { result } = setup();
    expect(result.current.locale).toBe(DEFAULT_LOCALE);
  });

  it("persists locale to localStorage on setLocale", () => {
    const { result } = setup();
    act(() => result.current.setLocale("ar"));
    expect(localStorage.getItem(STORAGE_KEY)).toBe("ar");
  });

  it("updates <html lang> on setLocale", () => {
    const { result } = setup();
    expect(document.documentElement.lang).toBe("en");
    act(() => result.current.setLocale("ar"));
    expect(document.documentElement.lang).toBe("ar");
  });

  it("updates <html dir> on setLocale (ar = rtl)", () => {
    const { result } = setup();
    expect(document.documentElement.dir).toBe("ltr");
    act(() => result.current.setLocale("ar"));
    expect(document.documentElement.dir).toBe("rtl");
  });

  it("sets <html dir> to ltr for non-ar locales", () => {
    const { result } = setup();
    act(() => result.current.setLocale("fr"));
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("throws when useI18n is used outside I18nProvider", () => {
    expect(() => renderHook(() => useI18n())).toThrow(
      "useI18n must be used within an <I18nProvider>.",
    );
  });
});

describe("t() — `useI18n().t` (lookup + interpolation)", () => {
  it("resolves a simple key", () => {
    const { result } = setup();
    expect(result.current.t("common.cancel")).toBe("Cancel");
  });

  it("resolves a nested key", () => {
    const { result } = setup();
    expect(result.current.t("auth.login.title")).toBe("Welcome back");
  });

  it("interpolates single-brace placeholders", () => {
    const { result } = setup();
    expect(result.current.t("patient.detail.responsesCount", { count: 3 })).toBe(
      "3 pharmacies responded",
    );
  });

  it("interpolates double-brace placeholders", () => {
    const { result } = setup();
    expect(result.current.t("admin.operations.healthSnapshot", { when: "30s ago" })).toBe(
      "Snapshot 30s ago",
    );
  });

  it("returns the key when no match is found", () => {
    const { result } = setup();
    expect(result.current.t("nonexistent.deep.key")).toBe("nonexistent.deep.key");
  });

  it("returns interpolated key when params are provided but no match", () => {
    const { result } = setup();
    expect(result.current.t("nonexistent", { x: 1 })).toBe("nonexistent");
  });

  it("returns the French value when the key is overridden in fr", () => {
    localStorage.setItem(STORAGE_KEY, "fr");
    const { result } = setup();
    expect(result.current.t("common.cancel")).toBe("Annuler");
  });

  it("falls back to key string when both active and English lack the key", () => {
    localStorage.setItem(STORAGE_KEY, "fr");
    const { result } = setup();
    expect(result.current.t("common.missingKey")).toBe("common.missingKey");
  });
});

describe("static t()", () => {
  it("resolves a key against the default locale", () => {
    expect(staticT("common.appName")).toBe("Pharmy");
  });

  it("interpolates", () => {
    expect(staticT("patient.dashboard.greeting", { name: "Alice" })).toBe("Hello, Alice");
  });

  it("returns the key when not found", () => {
    expect(staticT("missing.key")).toBe("missing.key");
  });
});

describe("register — edge: setLocale with the same locale", () => {
  it("does not double-persist or throw when setting the same locale", () => {
    localStorage.setItem(STORAGE_KEY, "en");
    const { result } = setup();
    expect(() => act(() => result.current.setLocale("en"))).not.toThrow();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("en");
  });
});

describe("register — RTL helper (dir)", () => {
  it("dir('ar') returns 'rtl'", async () => {
    const { dir } = await import("@/i18n");
    expect(dir("ar")).toBe("rtl");
  });

  it("dir('en') returns 'ltr'", async () => {
    const { dir } = await import("@/i18n");
    expect(dir("en")).toBe("ltr");
  });
});

describe("review notification copy — no internal-process language", () => {
  const KINDS = [
    "manual_review_approved",
    "manual_review_rejected",
    "manual_review_expired",
    "compliance_review_approved",
    "compliance_review_rejected",
    "compliance_review_expired",
  ] as const;
  const forbidden = /admin|moder|compli|review|r\u00e9vision|مراجعة/i;

  function assertCleanLocale(locale: "en" | "fr" | "ar") {
    localStorage.setItem(STORAGE_KEY, locale);
    const { result } = setup();
    for (const kind of KINDS) {
      const title = result.current.t(`notifications.types.${kind}.title`);
      const message = result.current.t(`notifications.types.${kind}.message`);
      // Must resolve to a real string, not the raw key fallback.
      expect(title).not.toContain("notifications.types");
      expect(message).not.toContain("notifications.types");
      expect(title).not.toMatch(forbidden);
      expect(message).not.toMatch(forbidden);
    }
  }

  it("en: the six review kinds carry no moderation/compliance/admin wording", () => {
    assertCleanLocale("en");
  });

  it("fr: the six review kinds carry no moderation/compliance/admin wording", () => {
    assertCleanLocale("fr");
  });

  it("ar: the six review kinds carry no moderation/compliance/admin wording", () => {
    assertCleanLocale("ar");
  });
});
