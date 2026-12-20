import { Languages, LogOut, LogOutIcon } from "lucide-react";

import { useAuth } from "@/auth";
import { useLogout } from "@/hooks/useLogout";
import { Avatar } from "@/components/ui/avatar";
import * as DropdownMenu from "@/components/ui/dropdown-menu";
import { useI18n, type Locale } from "@/i18n";
import { USER_ROLE_LABEL_KEY } from "@/lib/domain";

const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "common.locales.en" },
  { value: "fr", label: "common.locales.fr" },
  { value: "ar", label: "common.locales.ar" },
];

export function UserMenu() {
  const { t, locale, setLocale } = useI18n();
  const { user, role } = useAuth();
  const signOut = useLogout();
  const displayName = user?.name?.trim() || user?.phone || t("common.account");

  return (
    <DropdownMenu.DropdownMenu>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-button p-3 text-left transition-colors duration-fast ease-standard hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar name={displayName} size="lg" />
          <span className="hidden min-w-0 flex-1 flex-col lg:flex">
            <span className="truncate text-base font-medium text-foreground">{displayName}</span>
            {role ? (
              <span className="text-sm capitalize text-muted-foreground">{t(USER_ROLE_LABEL_KEY[role])}</span>
            ) : null}
          </span>
        </button>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align="end" className="w-60">
        <DropdownMenu.DropdownMenuLabel>
          {t("common.signedInAs")}
          <div className="truncate text-sm font-medium text-foreground">{user?.phone}</div>
        </DropdownMenu.DropdownMenuLabel>
        <DropdownMenu.DropdownMenuSeparator />
        <DropdownMenu.DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {t("common.localeLabel")}
        </DropdownMenu.DropdownMenuLabel>
        {LOCALES.map((l) => (
          <DropdownMenu.DropdownMenuItem
            key={l.value}
            onSelect={() => setLocale(l.value)}
            className="gap-3 px-4 py-2 text-sm"
          >
            <Languages className="h-4 w-4" aria-hidden />
            <span>{t(l.label)}</span>
            {locale === l.value ? (
              <span className="ml-auto text-xs text-primary">{t("common.active")}</span>
            ) : null}
          </DropdownMenu.DropdownMenuItem>
        ))}
        <DropdownMenu.DropdownMenuSeparator />
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut()}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOut aria-hidden /> {t("common.signOut")}
        </DropdownMenu.DropdownMenuItem>
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut({ everywhere: true })}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOutIcon aria-hidden /> {t("common.signOutEverywhere")}
        </DropdownMenu.DropdownMenuItem>
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  );
}
