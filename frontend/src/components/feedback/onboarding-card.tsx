import { type ReactNode } from "react";
import { Sparkles, X } from "lucide-react";
import { Link } from "react-router-dom";

import { useDismissedTip } from "@/hooks/useDismissedTip";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";

export interface OnboardingCardProps {
  /** Stable id; bump it to resurface after copy changes. */
  id: string;
  title: string;
  body: string;
  /** Optional CTA label + destination. */
  ctaLabel?: string;
  ctaTo?: string;
  /** Optional icon. Defaults to a sparkle. */
  icon?: ReactNode;
  className?: string;
}

/**
 * Dismissible first-run onboarding card (F2.11). Renders nothing once
 * dismissed (per-id, persisted via useDismissedTip). Accessible: dismiss is a
 * labelled button; the card is a polite region so screen readers announce it.
 */
export function OnboardingCard({
  id,
  title,
  body,
  ctaLabel,
  ctaTo,
  icon,
  className,
}: OnboardingCardProps) {
  const { t } = useI18n();
  const { dismissed, dismiss } = useDismissedTip(id);

  if (dismissed) return null;

  return (
    <section
      aria-label={title}
      className={cn(
        "relative flex flex-col gap-3 overflow-hidden rounded-lg border border-primary/30 bg-gradient-to-br from-primary-50/70 to-card p-5",
        "data-[state=open]:animate-slide-up",
        className,
      )}
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>

      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          {icon ?? <Sparkles className="h-5 w-5" aria-hidden />}
        </span>
        <div className="flex flex-col gap-1 pr-6">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>
      </div>

      {ctaLabel && ctaTo ? (
        <div className="pl-[3.25rem]">
          <Button asChild size="sm" variant="primary">
            <Link to={ctaTo}>{ctaLabel}</Link>
          </Button>
        </div>
      ) : ctaLabel ? (
        <div className="pl-[3.25rem]">
          <Button size="sm" variant="outline" onClick={dismiss}>
            {ctaLabel}
          </Button>
        </div>
      ) : null}

      <span className="sr-only">{t("onboarding.dismiss")}</span>
    </section>
  );
}
