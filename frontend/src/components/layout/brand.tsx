import { Link } from "react-router-dom";

import { cn } from "@/lib/cn";

export interface BrandProps {
  /** Optional sub-label under the wordmark. */
  subtitle?: string;
  className?: string;
  to?: string;
}

/** Pharmy wordmark + mark. Used in headers and the auth split-screen. */
export function Brand({ subtitle, className, to = "/" }: BrandProps) {
  return (
    <Link
      to={to}
      className={cn("inline-flex items-center gap-2", className)}
      aria-label="Pharmy home"
    >
      <img
        src="/logo-bg-sm.webp"
        alt="Pharmy"
        width={240}
        height={160}
        className="h-12 w-auto"
      />
      {subtitle ? (
        <span className="text-xs text-foreground/70">{subtitle}</span>
      ) : null}
    </Link>
  );
}
