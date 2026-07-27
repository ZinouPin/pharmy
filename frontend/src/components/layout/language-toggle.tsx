import { Languages } from "lucide-react";

import { cn } from "@/lib/cn";
import * as DropdownMenu from "@/components/ui/dropdown-menu";
import { useI18n, type Locale } from "@/i18n";

const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "common.locales.en" },
  { value: "fr", label: "common.locales.fr" },
  { value: "ar", label: "common.locales.ar" },
];

const LOCALE_CODE: Record<Locale, string> = {
  en: "EN",
  fr: "FR",
  ar: "AR",
};

export function LanguageToggle({ className }: { className?: string }) {
  const { t, locale, setLocale } = useI18n();

  return (
    <DropdownMenu.DropdownMenu>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex w-full items-center gap-2 rounded-button px-3 py-2 text-sm text-muted-foreground transition-colors duration-fast ease-standard hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          aria-label={t("common.localeLabel")}
        >
          <Languages className="h-4 w-4 shrink-0" aria-hidden />
          <span className="font-medium tabular-nums tracking-wider">{LOCALE_CODE[locale]}</span>
        </button>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align="start" side="top" className="w-40">
        <DropdownMenu.DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {t("common.localeLabel")}
        </DropdownMenu.DropdownMenuLabel>
        {LOCALES.map((l) => (
          <DropdownMenu.DropdownMenuItem
            key={l.value}
            onSelect={() => setLocale(l.value)}
            className="gap-3 px-4 py-2 text-sm"
          >
            <span>{t(l.label)}</span>
            {locale === l.value ? (
              <span className="ml-auto text-xs text-primary">{t("common.active")}</span>
            ) : null}
          </DropdownMenu.DropdownMenuItem>
        ))}
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  );
}
