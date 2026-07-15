import { type ReactNode } from "react";
import { Search } from "lucide-react";

import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";

export interface SearchToolbarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  ariaLabel?: string;
  /** Optional right-aligned actions (refresh, export, add). */
  actions?: ReactNode;
  className?: string;
}

/**
 * SearchToolbar (Phase 9.5, B3) — a search field with a leading icon and
 * optional trailing actions. Extracts the repeated absolute-positioned
 * `<Search>` + `pl-9` input pattern (seen in feed, audit, users, pharmacies).
 * Enter submits when `onSubmit` is provided.
 */
export function SearchToolbar({
  value,
  onChange,
  onSubmit,
  placeholder = "Search…",
  ariaLabel = "Search",
  actions,
  className,
}: SearchToolbarProps) {
  return (
    <div className={cn("flex flex-col gap-2 sm:flex-row sm:items-center", className)}>
      <div className="flex-1">
        <Input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit?.();
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          leftAdornment={<Search className="h-4 w-4" />}
        />
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
