import { type HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

/** Shimmer placeholder. Compose to match the shape of real content. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-muted", className)}
      aria-hidden
      {...props}
    />
  );
}
