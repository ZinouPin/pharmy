import { useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface AvatarProps {
  /** Image source URL. Falls back to initials when absent or on load error. */
  src?: string | null;
  /** Name used to derive initials + alt text. */
  name: string;
  /** Image alt text override (defaults to the name). */
  alt?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Optional extra content (e.g. a status dot) positioned by the consumer. */
  children?: ReactNode;
}

const sizeClasses = {
  sm: "h-8 w-8 text-xs",
  md: "h-9 w-9 text-sm",
  lg: "h-12 w-12 text-base",
} as const;

/** Derive up to two uppercase initials from a name/phone/email string. */
function initialsOf(name: string): string {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

/**
 * Avatar (Phase 9.5, B2) — image with initials fallback. Extracts the avatar
 * pattern currently inlined in the AppShell UserMenu. When `src` fails to load
 * it falls back to initials automatically (no broken-image state).
 */
export function Avatar({ src, name, alt, size = "md", className, children }: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const showImage = Boolean(src) && !imgError;

  return (
    <span className={cn("relative inline-flex", className)}>
      {showImage ? (
        <img
          src={src ?? undefined}
          alt={alt ?? name}
          onError={() => setImgError(true)}
          className={cn(
            "rounded-badge object-cover ring-1 ring-border",
            sizeClasses[size],
          )}
        />
      ) : (
        <span
          aria-label={alt ?? name}
          className={cn(
            "inline-flex items-center justify-center rounded-badge bg-primary-50 font-semibold text-primary-700 ring-1 ring-border",
            sizeClasses[size],
          )}
        >
          {initialsOf(name) || "?"}
        </span>
      )}
      {children}
    </span>
  );
}
