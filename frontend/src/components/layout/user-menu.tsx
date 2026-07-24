import { LogOut, LogOutIcon } from "lucide-react";

import { useAuth } from "@/auth";
import { useLogout } from "@/hooks/useLogout";
import { USER_ROLE_LABEL } from "@/lib/domain";
import { Avatar } from "@/components/ui/avatar";
import * as DropdownMenu from "@/components/ui/dropdown-menu";

export function UserMenu() {
  const { user, role } = useAuth();
  const signOut = useLogout();
  const displayName = user?.name?.trim() || user?.phone || "Account";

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
              <span className="text-sm capitalize text-muted-foreground">{USER_ROLE_LABEL[role]}</span>
            ) : null}
          </span>
        </button>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align="end" className="w-60">
        <DropdownMenu.DropdownMenuLabel>
          Signed in as
          <div className="truncate text-sm font-medium text-foreground">{user?.phone}</div>
        </DropdownMenu.DropdownMenuLabel>
        <DropdownMenu.DropdownMenuSeparator />
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut()}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOut aria-hidden /> Sign out
        </DropdownMenu.DropdownMenuItem>
        <DropdownMenu.DropdownMenuItem
          onSelect={() => void signOut({ everywhere: true })}
          className="gap-3 px-4 py-3 text-base [&_svg]:h-5 [&_svg]:w-5"
        >
          <LogOutIcon aria-hidden /> Sign out everywhere
        </DropdownMenu.DropdownMenuItem>
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  );
}
