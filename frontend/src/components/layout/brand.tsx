import { Link } from "react-router-dom";

import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

export interface BrandProps {
  /** Optional sub-label under the wordmark. */
  subtitle?: string;
  className?: string;
  to?: string;
}

/** Pharmy wordmark + mark. Used in headers and the auth split-screen. */
export function Brand({ subtitle, className, to = "/" }: BrandProps) {
  const { t } = useI18n();
  return (
    <Link
      to={to}
      className={cn("inline-flex items-center gap-2", className)}
      aria-label={t("brand.homeLinkAria")}
    >
      <img
        src="/logo-bg-xs.webp"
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
