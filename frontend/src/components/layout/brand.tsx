import { Link } from "react-router-dom";

import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

export interface BrandProps {
  /** Optional sub-label under the wordmark. */
  subtitle?: string;
  className?: string;
  to?: string;
}

/**
 * Pharmy wordmark + mark. Used in headers and the auth split-screen.
 *
 * Phase F11 a11y: the `aria-label="Pharmy home"` is only applied when no
 * `subtitle` is present. When a subtitle is rendered, its visible text is
 * part of the link's accessible name (along with the `<img alt>`); layering
 * an aria-label on top replaces that visible text in the accessible name,
 * which fails axe `label-content-name-mismatch` (visible text MUST be
 * included in the accessible name). The no-subtitle path keeps the
 * aria-label because the img alt alone ("Pharmy") is a less descriptive
 * destination label.
 */
export function Brand({ subtitle, className, to = "/" }: BrandProps) {
  const { t } = useI18n();
  return (
    <Link
      to={to}
      className={cn("inline-flex items-center gap-2", className)}
      aria-label={subtitle ? undefined : t("brand.homeLinkAria")}
    >
      <img
        src="/logo-bg-sm.webp"
        alt={t("brand.logAlt")}
        width={120}
        height={80}
        className="h-12 w-auto"
      />
      {subtitle ? (
        <span className="text-xs text-foreground/70">{subtitle}</span>
      ) : null}
    </Link>
  );
}
