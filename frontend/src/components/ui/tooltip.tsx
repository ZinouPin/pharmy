import { type ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/cn";

/**
 * Tooltip (Phase 9.5, B2) — Radix Tooltip wrapper. The Radix dependency was
 * installed but unused; this wires it to the tokens. Wrap the app (or a
 * subtree) once in <TooltipProvider> and use <Tooltip> per trigger.
 *
 * Accessibility: Radix exposes the content via aria-describedby; keyboard users
 * see the tooltip on focus. Content remains dismissible via ESC.
 */

export const TooltipProvider = TooltipPrimitive.Provider;

export interface TooltipProps {
  /** The element that triggers the tooltip on hover/focus. */
  children: ReactNode;
  /** Tooltip text (plain string recommended for screen readers). */
  content: ReactNode;
  /** Side of the trigger the tooltip appears on. */
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
  /** Render as open (controlled). */
  open?: boolean;
  /** Default open state (uncontrolled). */
  defaultOpen?: boolean;
  /** Fired when open state changes (controlled). */
  onOpenChange?: (open: boolean) => void;
}

export function Tooltip({
  children,
  content,
  side = "top",
  className,
  open,
  defaultOpen,
  onOpenChange,
}: TooltipProps) {
  return (
    <TooltipPrimitive.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      delayDuration={200}
    >
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-tooltip max-w-xs rounded-button border border-border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md",
            "data-[state=delayed-open]:animate-fade-in data-[state=instant-open]:animate-fade-in",
            "focus-visible:outline-none",
            className,
          )}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-popover" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
