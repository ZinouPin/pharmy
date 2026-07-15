import { type HTMLAttributes } from "react";

import { cn } from "@/lib/cn";
import { Container } from "@/components/layout/container";

export interface PageContainerProps extends HTMLAttributes<HTMLDivElement> {
  /** Max width cap (forwarded to Container). */
  size?: "sm" | "md" | "lg" | "xl" | "full";
  /** Extra bottom padding on mobile for the bottom tab bar (default true). */
  withMobileInset?: boolean;
}

/**
 * PageContainer (Phase 9.5, B3) — the standard page-level wrapper.
 *
 * Encodes the vertical rhythm every page already used by hand
 * (`flex flex-col gap-6`) plus the responsive horizontal Container. Pages
 * compose <PageContainer><PageHeader/>…<PageContainer/> instead of re-typing
 * the wrapper + gap each time.
 */
export function PageContainer({
  size = "lg",
  withMobileInset = true,
  className,
  children,
  ...props
}: PageContainerProps) {
  return (
    <Container size={size} className="focus:outline-none">
      <div
        className={cn(
          "flex flex-col gap-6",
          withMobileInset && "pb-24 lg:pb-0",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </Container>
  );
}
