import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/**
 * ThemeProvider — activates the dark-mode token set (Phase 9.5, D2).
 *
 * The dark CSS tokens always existed but were dead code (nothing ever added
 * `.dark` to <html>). This provider resolves the active theme from:
 *   1. localStorage["pharmy-theme"] (explicit user choice), else
 *   2. the OS `prefers-color-scheme`, else
 *   3. "light" (default).
 *
 * It toggles `document.documentElement.classList` ("dark"), persists the choice,
 * and re-resolves when the OS preference changes (only while the user hasn't
 * made an explicit choice).
 *
 * The no-flash inline script in index.html applies the initial class before
 * React mounts; this provider keeps it in sync thereafter.
 */

export type Theme = "light" | "dark";

export const STORAGE_KEY = "pharmy-theme";

interface ThemeContextValue {
  theme: Theme;
  /** Whether the user has made an explicit choice (vs following the OS). */
  isExplicit: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getStoredTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "dark" || stored === "light" ? stored : null;
  } catch {
    // localStorage may be unavailable (private mode / sandbox) — fall back.
    return null;
  }
}

function applyThemeClass(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

export interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [explicit, setExplicit] = useState<Theme | null>(() => getStoredTheme());
  const [systemTheme, setSystemTheme] = useState<Theme>(() => getSystemTheme());

  const theme = explicit ?? systemTheme;

  // Keep the <html> class in sync with the resolved theme.
  useEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  // Follow OS preference changes when the user hasn't chosen explicitly.
  useEffect(() => {
    if (explicit !== null) return; // user override active — stop tracking OS.
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemTheme(e.matches ? "dark" : "light");
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, [explicit]);

  const setTheme = useCallback((next: Theme) => {
    setExplicit(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore persistence failures (private mode) */
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, isExplicit: explicit !== null, setTheme, toggleTheme }),
    [theme, explicit, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export { ThemeContext };
