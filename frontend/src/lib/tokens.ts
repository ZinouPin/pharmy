/**
 * Design-token TS mirror (Phase 9.5).
 *
 * The canonical source of truth is `src/styles/globals.css` (CSS custom
 * properties). This module mirrors the values that JS consumers need at
 * runtime — primarily Recharts theming and any code that builds styles
 * dynamically — so charts and dynamic UI stay in lockstep with the CSS layer
 * without duplicating the actual color values in two places.
 *
 * When you change a value in globals.css, update it here too. The two are
 * intentionally kept separate (CSS vars can't be read synchronously during
 * SSR / chart-init in all cases), but the values MUST match.
 *
 * Colors are stored as HSL-channel triplets (no `hsl()` wrapper) so they can
 * be composed with opacity or wrapped in `hsl()` / `hsla()` as needed. Use the
 * `hsl()` helper to produce a CSS color string.
 */

export type HslChannels = `${number} ${number}% ${number}%`;

/** Wrap HSL channels in a CSS `hsl()` color string. */
export function hsl(channels: HslChannels, alpha?: number): string {
  return alpha == null ? `hsl(${channels})` : `hsl(${channels} / ${alpha})`;
}

export const colorTokens = {
  primary: {
    DEFAULT: "160 84% 39%",
    foreground: "0 0% 100%",
    50: "152 76% 97%",
    100: "152 81% 93%",
    600: "160 84% 33%",
    700: "162 82% 28%",
  },
  info: {
    DEFAULT: "199 89% 48%",
    foreground: "0 0% 100%",
    50: "204 100% 97%",
    100: "200 95% 93%",
    600: "201 96% 42%",
    700: "202 86% 35%",
  },
  secondary: { DEFAULT: "160 16% 22%", foreground: "150 20% 98%" },
  success: { DEFAULT: "142 71% 45%", foreground: "0 0% 100%" },
  warning: { DEFAULT: "38 92% 50%", foreground: "28 100% 12%" },
  danger: { DEFAULT: "0 72% 51%", foreground: "0 0% 100%" },
  muted: { DEFAULT: "150 16% 95%", foreground: "160 8% 42%" },
  background: { DEFAULT: "150 20% 99%", foreground: "160 30% 12%" },
  card: { DEFAULT: "0 0% 100%", foreground: "160 30% 12%" },
  border: { DEFAULT: "150 14% 90%" },
  foreground: { DEFAULT: "160 30% 12%" },
  gray: {
    50: "150 20% 99%",
    100: "150 16% 96%",
    200: "150 14% 90%",
    300: "150 10% 82%",
    400: "160 8% 60%",
    500: "160 8% 42%",
    600: "160 10% 30%",
    700: "160 16% 22%",
    800: "160 20% 16%",
    900: "160 30% 12%",
  },
} as const;

export const motionTokens = {
  duration: { fast: "150ms", normal: "200ms", slow: "300ms" },
  easing: {
    standard: "cubic-bezier(0.4, 0, 0.2, 1)",
    emphasized: "cubic-bezier(0.16, 1, 0.3, 1)",
    out: "cubic-bezier(0, 0, 0.2, 1)",
  },
} as const;

export const radiusTokens = {
  button: "10px",
  input: "12px",
  card: "18px",
  dialog: "24px",
  badge: "999px",
} as const;

export const zIndexTokens = {
  base: 0,
  dropdown: 10,
  sticky: 20,
  overlay: 30,
  modal: 40,
  toast: 50,
  tooltip: 60,
} as const;

/**
 * Recharts consumes these to color axes, grids, tooltips, and series. Charts
 * read colors via the current CSS-variable values at render time so they
 * re-theme automatically when light/dark flips.
 */
export const chartTheme = {
  // Read the live CSS variable so charts follow the active theme.
  cssVars: {
    primary: "hsl(var(--primary))",
    primary600: "hsl(var(--primary-600))",
    info: "hsl(var(--info))",
    success: "hsl(var(--success))",
    warning: "hsl(var(--warning))",
    danger: "hsl(var(--danger))",
    muted: "hsl(var(--muted-foreground))",
    border: "hsl(var(--border))",
    card: "hsl(var(--card))",
    foreground: "hsl(var(--foreground))",
  },
  grid: "hsl(var(--border))",
  axis: "hsl(var(--muted-foreground))",
  tooltipBg: "hsl(var(--popover))",
  tooltipBorder: "hsl(var(--border))",
  tooltipText: "hsl(var(--popover-foreground))",
  // Categorical series palette (brand-led).
  series: [
    "hsl(var(--primary))",
    "hsl(var(--info))",
    "hsl(var(--warning))",
    "hsl(var(--success))",
    "hsl(var(--danger))",
  ],
} as const;
