import { Loader2 } from "lucide-react";

import { cn } from "@/lib/cn";

export interface LoadingSpinnerProps {
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Accessible label; defaults to "Loading". */
  label?: string;
}

const sizeMap = {
  sm: "h-4 w-4",
  md: "h-6 w-6",
  lg: "h-10 w-10",
} as const;

/** Inline spinner with an sr-only label for screen readers. */
export function LoadingSpinner({ size = "md", className, label = "Loading" }: LoadingSpinnerProps) {
  return (
    <span role="status" aria-live="polite" className={cn("inline-flex items-center", className)}>
      <Loader2 className={cn("animate-spin text-primary", sizeMap[size])} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Full-area centered spinner, e.g. for page-level loading states. */
export function LoadingState({ label }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[40vh] w-full flex-col items-center justify-center gap-3 text-muted-foreground"
    >
      <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden />
      <span className="text-sm">{label ?? "Loading…"}</span>
    </div>
  );
}
