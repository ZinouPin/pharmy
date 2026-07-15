import { useContext } from "react";
import { ThemeContext, type Theme } from "./ThemeProvider";

export interface UseThemeReturn {
  theme: Theme;
  isExplicit: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

/**
 * Access the active theme + setters. Must be rendered inside <ThemeProvider>.
 */
export function useTheme(): UseThemeReturn {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a <ThemeProvider>");
  }
  return ctx;
}
