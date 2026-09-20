import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

export const FEED_ILLUSTRATION_SRC = "/feed-illustration.png";

export interface RequestBannerProps {
  /** Tile icon (e.g. <Pill /> or <FileText />), rendered in a tinted tile. */
  icon: ReactNode;
  /** Show the solid "New" pill above the headline. */
  isNew: boolean;
  newLabel: string;
  /** Big headline (request-specific or the generic banner title). */
  title: ReactNode;
  /** Muted subtitle under the headline. */
  subtitle?: ReactNode;
  /** Extra rows between the subtitle and the chip strip (e.g. phone). */
  children?: ReactNode;
  /** Bottom strip: status/type/countdown/chifa/response chips. */
  chips: ReactNode;
  /** Decorative chevron circle (aria-hidden — the card link owns a11y). */
  chevron?: boolean;
}

/**
 * Shared pharmacist request banner (feed, responses history, detail header).
 *
 * Wide banner language: icon tile | headline block | illustration tile |
 * chevron, with a soft chip strip below a divider. Privacy-safe by
 * construction — it only renders what callers pass (never patient
 * identity). The chevron is decorative; cards wrap the banner in their
 * own link (avoids nested-interactive a11y violations).
 */
export function RequestBanner({
  icon,
  isNew,
  newLabel,
  title,
  subtitle,
  children,
  chips,
  chevron = true,
}: RequestBannerProps) {
  return (
    <div className="relative flex flex-col">
      {/* Soft mint texture echoing the sidebar glow (decorative only). */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-primary/10 blur-2xl"
      />
      <div className="relative flex items-center gap-3">
        <span
          aria-hidden
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"
        >
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {isNew ? (
            <span className="inline-flex w-fit items-center rounded-full bg-success px-2 py-0.5 text-[11px] font-semibold text-success-foreground">
              {newLabel}
            </span>
          ) : null}
          <span className="text-lg font-extrabold leading-tight tracking-tight text-foreground">
            {title}
          </span>
          {subtitle ? (
            <span className="text-[13px] text-muted-foreground">{subtitle}</span>
          ) : null}
        </span>
        <span aria-hidden className="hidden shrink-0 sm:block">
          <img
            src={FEED_ILLUSTRATION_SRC}
            alt=""
            loading="lazy"
            className="h-20 w-24 object-contain drop-shadow-md"
          />
        </span>
        {chevron ? (
          <span
            aria-hidden
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground"
          >
            <ChevronRight className="h-5 w-5 rtl:rotate-180" />
          </span>
        ) : null}
      </div>

      {children}

      <div className="relative mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
        {chips}
      </div>
    </div>
  );
}
