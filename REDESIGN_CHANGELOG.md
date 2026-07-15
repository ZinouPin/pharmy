# Pharmy Frontend Redesign — Changelog

> Living document (Phase 9.5). Updated throughout the redesign. Every
> architectural decision, file created/modified/deleted, and remaining tech
> debt is recorded here so another engineer can follow the reasoning.

All changes are **presentation-layer only**. No backend, API contract, auth,
permissions, validation, business logic, or workflow is modified. See the
"Hard invariants" section at the bottom.

---

## Design decisions (rationale)

### D1. Brand color → emerald, teal retired to `info` accent
- **Decision**: `--primary` becomes emerald (`#10B981` family), matching the
  master prompt. The previous brand teal/sky (`#0EA5E9`) is preserved as a new
  semantic `--info` token so existing accent usage can migrate without loss.
- **Why**: Emerald reads as "pharmacy/health"; teal stays available for
  informational accents (links, info callouts, charts).
- **Impact**: `domain.ts` status→tone maps are additive only (`info` tone
  added; existing tones unchanged).

### D2. Dark mode activated
- **Decision**: The fully-wired-but-dead dark tokens are switched on via a
  `ThemeProvider` + header toggle (`ThemeProvider.tsx`), persisted to
  `localStorage["pharmy-theme"]`, defaulting to system preference. A pre-React
  inline script in `index.html` sets the `.dark` class before paint (no FOUC).
- **Why**: Completes an already-built feature; matches premium-SaaS feel.

### D3. Inter self-hosted via @fontsource
- **Decision**: `@fontsource/inter` (400/500/600/700) imported in `main.tsx`.
- **Why**: Inter was referenced in the Tailwind stack but never loaded (app
  rendered in Segoe UI/system fallback on Windows). Self-hosting avoids an
  external network dependency and works in air-gapped/restrictive-proxy envs.

### D4. Recharts for data visualization
- **Decision**: Add `recharts`; theme it from the centralized token object.
- **Why**: Analytics/dashboard had no chart lib (only tables/CSS bars). Recharts
  is lightweight, React-native, and easy to theme with design tokens.

### D5. Centralized token system (Phase 9.5)
- **Decision**: All design values (color, type, spacing, radius, shadow,
  z-index, motion, breakpoints) live as CSS custom properties in
  `globals.css`, mapped into Tailwind via `tailwind.config.js`, and mirrored in
  a typed `src/lib/tokens.ts` for JS consumers (charts, dynamic styling).
- **Why**: Single source of truth → no hardcoded values, no duplicated
  constants, no magic numbers. See Phase 9.5 spec.

---

## Token architecture

Source of truth: `src/styles/globals.css` (`:root` + `.dark`).
Tailwind mapping: `tailwind.config.js`.
JS mirror (charts/dynamic): `src/lib/tokens.ts`.

| Token group | Examples |
|---|---|
| Color | `--primary` (emerald ramp), `--info` (teal), `--success/--warning/--danger`, `--gray-50…900`, surfaces |
| Typography | `--font-sans`, `--text-xs…4xl`, `--font-normal/medium/semibold/bold`, `--leading-*`, `--tracking-*` |
| Spacing | 8px scale: 4/8/12/16/20/24/32/40/48/56/64/80/96 |
| Radius | `--radius-button:10px`, `--radius-input:12px`, `--radius-card:18px`, `--radius-dialog:24px`, `--radius-badge:999px` |
| Shadow | `--shadow-sm`, `--shadow-md`, `--shadow-lg` (dark-aware) |
| Z-index | `--z-base/dropdown/sticky/overlay/modal/toast/tooltip` |
| Motion | `--duration-fast/normal/slow`, `--ease-standard/emphasized/out` |
| Breakpoints | sm640/md768/lg1024/xl1280/2xl1536 |

---

## Components added

### Primitives (`src/components/ui/`)
(populated as built)

### Composites (`src/components/composite/`)
(populated as built)

### Charts (`src/components/charts/`)
(populated as built)

---

## Components modified
(populated as built)

## Components removed / merged
(populated as built — see "Safe deletion" entries)

---

## Files created
(populated as built)

## Files modified
(populated as built)

## Files deleted
(populated as built — each with safe-deletion evidence)

---

## Safe-deletion log
Every deletion recorded here with the reference analysis that justified it.
Items marked **CANDIDATE FOR REMOVAL** were preserved due to uncertainty.

(populated during Phase F)

---

## Performance improvements
(populated during Phase G)

## Accessibility improvements
(populated during Phase G)

## Responsive improvements
(populated during Phase G)

---

## Remaining technical debt
(populated as discovered — incl. "Candidate for Removal" items)

---

## Hard invariants (NOT touched — 100% functionality preserved)
- All `api/*` modules (HTTP client + resource endpoints)
- All `hooks/*` business logic
- `lib/prescriptionRedaction.ts` + redaction editor coordinate math
- `lib/requestStateMachine.ts`
- Fulfilment cycles (confirm/undo, cycle cap of 2)
- Phone-perk privacy boundaries
- NO-response anonymisation
- Auth/token/session, route guards + pharmacist status gating
- SSE + cross-tab cache bridges
- `useObjectUrl` 410/expired handling
- Chifa / prescription-mode / wilaya logic
- `domain.ts` tone→meta maps (additive `info` tone only)
- i18n keys (additive only)
- `test/setup.ts` polyfills (ResizeObserver, scrollIntoView, pointer capture)
