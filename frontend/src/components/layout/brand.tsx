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
      <span
        aria-hidden
        className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground"
      >
        <Cross className="h-5 w-5" />
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-lg font-bold tracking-tight text-foreground">
          Pharmy
        </span>
        {subtitle ? (
          <span className="text-xs text-muted-foreground">{subtitle}</span>
        ) : null}
      </span>
    </Link>
  );
}

function Cross(props: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={props.className} aria-hidden>
      <rect x="4" y="10" width="16" height="4" rx="1" />
      <rect x="10" y="4" width="4" height="16" rx="1" />
    </svg>
  );
}
