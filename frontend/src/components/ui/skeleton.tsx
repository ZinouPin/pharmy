import { type HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

/**
 * Shimmer placeholder (Phase 9.5). Compose to match the shape of real content.
 * Uses the token-driven `shimmer` animation (gradient sweep) rather than a flat
 * pulse for a more premium feel; the base `animate-pulse` fallback is applied
 * via the gradient's opacity so reduced-motion users still see a static block.
 */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-input bg-muted",
        // Shimmer sweep: a translucent highlight translating across the block.
        "after:absolute after:inset-0 after:-translate-x-full after:animate-shimmer",
        "after:bg-gradient-to-r after:from-transparent after:via-foreground/5 after:to-transparent",
        className,
      )}
      aria-hidden
      {...props}
    />
  );
}

/** A two-line text skeleton (title + subtitle). */
export function SkeletonText({
  className,
  lines = 2,
}: {
  className?: string;
  lines?: number;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)} aria-hidden>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={cn("h-3", i === lines - 1 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

/** A card-shaped skeleton for grid/dashboard loading states. */
export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-card border border-border bg-card p-5 shadow-sm",
        className,
      )}
      aria-hidden
    >
      <Skeleton className="h-9 w-9 rounded-button" />
      <Skeleton className="mt-4 h-7 w-20" />
      <Skeleton className="mt-2 h-3 w-32" />
    </div>
  );
}
