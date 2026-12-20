import { type ComponentPropsWithoutRef, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, MapPin, Search, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { findWilaya, useWilayas, type Wilaya } from "@/lib/algeria";
import {
  CommandRoot,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { useI18n } from "@/i18n";

// Floating-card geometry. The card is centered horizontally on the
// trigger and clamped to the viewport; vertically it flips above the
// trigger when there isn't room below.
const CARD_W_DESKTOP = 520;
const CARD_W_MIN = 320;
const CARD_MAX_H = 520;
const LIST_MAX_H = 350; // only the result list scrolls
const VIEWPORT_GAP = 12;

export interface WilayaMultiSelectProps {
  /** Selected codes (controlled). */
  value: string[];
  onChange: (codes: string[]) => void;
  /** Visible label rendered above the field. */
  label: string;
  /** Optional hint text rendered below the field. */
  hint?: string;
  /** Error message to surface. */
  error?: string;
  /** Disable the field. */
  disabled?: boolean;
  /** Placeholder for the search box. */
  placeholder?: string;
  /** Mark the field as required (visual indicator). */
  required?: boolean;
  /** Optional id for the trigger button (used by label `htmlFor`). */
  id?: string;
  /** id of the element that describes the field (for aria-describedby). */
  describedBy?: string;
}

/**
 * Multi-select Wilaya picker built on a cmdk Command palette.
 *
 * The trigger button + selected-chips row above it are unchanged from the
 * original component (so react-hook-form integration, validation, and the
 * "Clear all" affordance all keep working). The popover is now a premium
 * Command experience: sticky header, live search, alphabetical grouping,
 * and a sticky footer with the selection count + Apply action.
 *
 * Fully controlled: pass `value` and `onChange`. The component never
 * mutates selection on its own — it only reports user intent upstream.
 */
export function WilayaMultiSelect({
  value,
  onChange,
  label,
  hint,
  error,
  disabled,
  placeholder = "Search by wilaya...",
  required,
  id,
  describedBy,
}: WilayaMultiSelectProps) {
  const { t } = useI18n();
  const { wilayas, isLoading, error: loadError } = useWilayas();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardStyle, setCardStyle] = useState<React.CSSProperties>({});
  // Stable id for the popup listbox, referenced via aria-controls so the
  // trigger announces the element it controls.
  const listboxId = useId();
  // Stable id for the inline error/hint text, wired to the trigger via
  // aria-describedby so AT announces field errors. (aria-invalid is not valid
  // on role=button, so the error state is conveyed through this association
  // plus the role="alert" on the error text.)
  const errorId = useId();

  // Group the full wilaya list by first letter, preserving the canonical
  // order from /meta/wilayas inside each group. Recomputed only when the
  // underlying list changes (not on every keystroke).
  const grouped = useMemo(() => {
    const map = new Map<string, Wilaya[]>();
    for (const w of wilayas) {
      const letter = w.name_fr.charAt(0).toUpperCase();
      const bucket = map.get(letter);
      if (bucket) bucket.push(w);
      else map.set(letter, [w]);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [wilayas]);

  // cmdk custom filter — case-insensitive substring on name OR code.
  // Returns 1 for a match (cmdk ranks higher = better) and 0 to filter out.
  const commandFilter = useMemo<ComponentPropsWithoutRef<typeof CommandRoot>["filter"]>(
    () => (currentValue: string, searchQ: string) => {
      const needle = searchQ.trim().toLowerCase();
      if (!needle) return 1;
      // `currentValue` is the value= prop on the CommandItem, formatted as
      // `${name}|${code}` so we can match either token cleanly.
      const [name, code] = currentValue.split("|");
      if (name?.toLowerCase().includes(needle)) return 1;
      if (code?.includes(needle)) return 1;
      return 0;
    },
    [],
  );

  // Reposition the floating card on open / scroll / resize. Centered on the
  // trigger horizontally (clamped), flips above when no room below.
  useEffect(() => {
    if (!open) return;
    function position() {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;

      const usableW = viewW - VIEWPORT_GAP * 2;
      const width = Math.max(CARD_W_MIN, Math.min(CARD_W_DESKTOP, usableW));

      const triggerCenterX = rect.left + rect.width / 2;
      let left = triggerCenterX - width / 2;
      if (left + width > viewW - VIEWPORT_GAP) left = viewW - VIEWPORT_GAP - width;
      if (left < VIEWPORT_GAP) left = VIEWPORT_GAP;

      const gap = 8;
      const spaceBelow = viewH - rect.bottom;
      const spaceAbove = rect.top;
      let top: number;
      if (spaceBelow >= CARD_MAX_H + gap || spaceBelow >= spaceAbove) {
        top = rect.bottom + gap;
      } else {
        top = Math.max(VIEWPORT_GAP, rect.top - gap - CARD_MAX_H);
      }
      top = Math.min(top, viewH - CARD_MAX_H - VIEWPORT_GAP);
      top = Math.max(top, VIEWPORT_GAP);

      setCardStyle({ position: "fixed", top, left, width, maxHeight: CARD_MAX_H });
    }
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);

  // Close on outside click — check both the trigger and the portal card.
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        cardRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick, true);
    return () => document.removeEventListener("mousedown", onDocClick, true);
  }, [open]);

  // Close on Escape — global listener works across the portal boundary.
  // (cmdk also handles Escape inside the palette, but the global listener
  // guarantees the popover closes even when focus hasn't moved into it.)
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Reset the search field each time the palette opens, so the user always
  // starts from the full alphabetised list.
  useEffect(() => {
    if (open) setSearch("");
  }, [open]);

  function toggle(code: string) {
    if (value.includes(code)) {
      onChange(value.filter((c) => c !== code));
    } else {
      onChange([...value, code]);
    }
  }

  function remove(code: string) {
    onChange(value.filter((c) => c !== code));
  }

  function clearAll() {
    onChange([]);
  }

  // Open the palette from the trigger via keyboard (Enter / Space / ArrowDown).
  function onTriggerKeyDown(e: React.KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      setOpen(true);
    }
  }

  const invalid = Boolean(error);
  // Merge any caller-supplied describedBy with our own error element id so the
  // trigger points at the error text (and any external describer) when present.
  const described = [describedBy, invalid ? errorId : null]
    .filter(Boolean)
    .join(" ")
    .trim();

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label
          htmlFor={id}
          className="text-sm font-medium text-foreground"
        >
          {label}
          {required ? (
            <span aria-hidden className="ml-0.5 text-danger">*</span>
          ) : null}
        </label>
      ) : null}

      {value.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {value.map((code) => {
            const w = findWilaya(wilayas, code);
            return (
              <span
                key={code}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
              >
                <MapPin className="h-4 w-4" aria-hidden />
                {w?.name_fr ?? code}
                <button
                  type="button"
                  onClick={() => remove(code)}
                  disabled={disabled}
                  aria-label={t("common.remove", { name: w?.name_fr ?? code })}
                  className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-primary/70 hover:bg-primary/20 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </span>
            );
          })}
          {value.length > 1 ? (
            <button
              type="button"
              onClick={clearAll}
              disabled={disabled}
              className="text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("common.clearAll")}
            </button>
          ) : null}
        </div>
      ) : null}

      <button
        id={id}
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        disabled={disabled || isLoading}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-describedby={described || undefined}
        className={cn(
          "flex h-12 w-full items-center justify-between rounded-input border border-input bg-card px-4 text-sm shadow-sm transition-all duration-fast ease-standard",
          "hover:border-ring/50",
          "focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background",
          open && "border-primary/30 ring-2 ring-primary/[0.12]",
          invalid ? "border-danger" : "",
          disabled ? "cursor-not-allowed opacity-50" : "",
        )}
      >
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <MapPin className="h-5 w-5" aria-hidden />
          {isLoading
            ? t("common.loading")
            : loadError
              ? t("common.loadError")
              : value.length === 0
                ? t("common.pickWilayas")
                : t("common.nSelected", { count: String(value.length) })}
        </span>
        <ChevronDown
          className={cn(
            "h-5 w-5 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open
        ? createPortal(
            <div
              ref={cardRef}
              style={cardStyle}
              role="dialog"
              aria-modal="false"
              aria-label={t("common.selectWilayas")}
              className={cn(
                "z-[60] flex flex-col overflow-hidden rounded-[18px] border border-border/60 bg-popover text-left",
                "shadow-2xl shadow-black/[0.16] ring-1 ring-black/[0.04] backdrop-blur",
                "origin-top animate-pop-in",
              )}
            >
              <CommandRoot
                filter={commandFilter}
                className="flex min-h-0 flex-1 flex-col"
                loop
              >
                {/* Header — title + subtitle. Stays fixed above the search input. */}
                <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold leading-tight text-foreground">
                      {t("common.selectWilayas")}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t("common.chooseWilayasHint")}
                    </p>
                  </div>
                </div>

                {/* Search input — sticky, large, with leading icon. */}
                <div className="px-5 pb-3">
                  <CommandInput
                    value={search}
                    onValueChange={setSearch}
                    placeholder={placeholder}
                    aria-label={t("common.searchWilayas")}
                    className="border border-border bg-background px-3 rounded-xl"
                    trailing={
                      search ? (
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          aria-label={t("common.clearSearch")}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      ) : null
                    }
                  />
                </div>

                {/* Selected summary — visible while searching, click a row to deselect. */}
                {value.length > 0 ? (
                  <div className="mx-5 mb-3 rounded-xl border border-primary/15 bg-primary/[0.04] px-3 py-2.5">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/80">
                      {t("common.selected")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {value.map((code) => {
                        const w = findWilaya(wilayas, code);
                        return (
                          <span
                            key={code}
                            className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm shadow-primary/20"
                          >
                            <Check className="h-3 w-3" aria-hidden />
                            {w?.name_fr ?? code}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Result list — the only region that scrolls. */}
                <CommandList
                  id={listboxId}
                  className="mx-3 mb-1 flex-1 overflow-y-auto"
                  style={{ maxHeight: LIST_MAX_H }}
                >
                  <CommandEmpty>
                    <div className="flex flex-col items-center gap-3 py-8 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted/60">
                        <Search className="h-5 w-5 text-muted-foreground/60" aria-hidden />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground">{t("common.noWilayaFound")}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{t("common.tryAnotherSearch")}</p>
                      </div>
                    </div>
                  </CommandEmpty>

                  {grouped.map(([letter, items]) => (
                    <CommandGroup key={letter} heading={letter}>
                      {items.map((w) => {
                        const selected = value.includes(w.code);
                        return (
                          <CommandItem
                            key={w.code}
                            value={`${w.name_fr}|${w.code}`}
                            onSelect={() => toggle(w.code)}
                            aria-label={w.name_fr}
                            className={cn(
                              "group h-12 py-0",
                              selected &&
                                "bg-primary text-primary-foreground data-[selected=true]:bg-primary data-[selected=true]:text-primary-foreground",
                            )}
                          >
                            <span
                              className={cn(
                                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors",
                                selected
                                  ? "bg-primary-foreground/20 text-primary-foreground"
                                  : "bg-primary/10 text-primary group-data-[selected=true]:bg-primary/15",
                              )}
                            >
                              <MapPin className="h-4 w-4" aria-hidden />
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm font-medium leading-tight">
                                {w.name_fr}
                              </span>
                              <span
                                className={cn(
                                  "text-[11px] leading-tight",
                                  selected ? "text-primary-foreground/70" : "text-muted-foreground",
                                )}
                              >
                                {t("common.provinceNumber", { code: w.code })}
                              </span>
                            </span>
                            <span
                              aria-hidden
                              className={cn(
                                "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-all duration-150",
                                selected
                                  ? "border-primary-foreground bg-primary-foreground text-primary"
                                  : "border-border bg-background text-transparent group-data-[selected=true]:border-primary/40",
                              )}
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden />
                            </span>
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  ))}
                </CommandList>

                {/* Sticky footer — selection count + Apply. */}
                <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-popover/95 px-5 py-3 backdrop-blur supports-[backdrop-filter]:bg-popover/85">
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    {value.length === 0
                      ? t("common.noWilayasSelected")
                      : t("common.nWilayasSelected", { count: String(value.length) })}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-muted-foreground transition-all duration-[180ms] ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover active:scale-[0.97]"
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="inline-flex h-10 items-center justify-center rounded-lg bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-sm transition-all duration-[180ms] ease-out hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover active:scale-[0.97]"
                    >
                      {t("common.apply")}
                    </button>
                  </div>
                </div>
              </CommandRoot>
            </div>,
            document.body,
          )
        : null}

      {error ? (
        <p id={errorId} className="text-xs text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={errorId} className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
