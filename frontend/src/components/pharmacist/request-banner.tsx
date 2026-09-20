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
    <div className="flex flex-col">
      <div className="flex items-center gap-3 sm:gap-4">
        <span
          aria-hidden
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary sm:h-16 sm:w-16"
        >
          {icon}
        </span>
        <span aria-hidden className="hidden w-px self-stretch bg-border/60 sm:block" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {isNew ? (
            <span className="inline-flex w-fit items-center rounded-full bg-success px-2.5 py-0.5 text-xs font-semibold text-success-foreground">
              {newLabel}
            </span>
          ) : null}
          <span className="text-xl font-extrabold leading-tight tracking-tight text-foreground sm:text-2xl">
            {title}
          </span>
          {subtitle ? (
            <span className="text-sm text-muted-foreground">{subtitle}</span>
          ) : null}
        </span>
        <span aria-hidden className="hidden shrink-0 sm:block">
          <img
            src={FEED_ILLUSTRATION_SRC}
            alt=""
            loading="lazy"
            className="h-24 w-24 rounded-xl bg-black object-cover"
          />
        </span>
        {chevron ? (
          <span
            aria-hidden
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground"
          >
            <ChevronRight className="h-6 w-6 rtl:rotate-180" />
          </span>
        ) : null}
      </div>

      {children}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        {chips}
      </div>
    </div>
  );
}
