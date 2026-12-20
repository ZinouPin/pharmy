import { type ReactNode, useState } from "react";
import { LogOut, LogOutIcon, ShieldCheck } from "lucide-react";

import { useAuth } from "@/auth";
import { useLogout } from "@/hooks/useLogout";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { UserStatusPill } from "@/components/ui/status-pill";
import { USER_ROLE_LABEL_KEY } from "@/lib/domain";
import { formatDateTime } from "@/lib/time";
import { useI18n } from "@/i18n";
import { WilayaPreferenceCard } from "@/features/settings/WilayaPreferenceCard";

/**
 * Shared account + security settings (F2.9). Renders account information and
 * the logout / logout-all actions, used by patient, pharmacist, and admin
 * settings pages. Callers can inject role-specific content via `extras`.
 */
export interface AccountSettingsProps {
  /** Role-specific extra cards (e.g. admin maintenance toggle). */
  extras?: ReactNode;
}

export function AccountSettings({ extras }: AccountSettingsProps) {
  const { user, role, status } = useAuth();
  const { t } = useI18n();
  const signOut = useLogout();
  const [confirmAll, setConfirmAll] = useState(false);

  const phone = user?.phone ?? "—";
  const name = user?.name?.trim();
  const initials = (name || phone).charAt(0).toUpperCase();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("profile.title")} />

      {/* Account info */}
      <Card>
        <CardHeader>
          <CardTitle>{t("profile.accountInfo")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-lg font-semibold text-primary-700">
              {initials}
            </span>
            <div className="flex flex-col">
              <span className="font-medium text-foreground">{name || "Account"}</span>
              <span className="text-sm text-muted-foreground">{phone}</span>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
            <div className="flex flex-col gap-1">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">{t("profile.roleLabel")}</dt>
              <dd>{role ? t(USER_ROLE_LABEL_KEY[role]) : "—"}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">{t("profile.statusLabel")}</dt>
              <dd>{status ? <UserStatusPill status={status} /> : "—"}</dd>
            </div>
            <div className="col-span-2 flex flex-col gap-1">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">{t("profile.joinedLabel")}</dt>
              <dd>{user?.created_at ? formatDateTime(user.created_at) : "—"}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {extras}

      {/* Default wilaya preference (patient + pharmacist; null for admins). */}
      <WilayaPreferenceCard />

      {/* Security */}
      <Card>
        <CardHeader>
          <CardTitle>{t("profile.security")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">{t("common.signOut")}</p>
              <p className="text-xs text-muted-foreground">{t("profile.signOutBody")}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void signOut()} leftIcon={<LogOut className="h-4 w-4" />}>
              {t("common.signOut")}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-border pt-3">
            <div>
              <p className="text-sm font-medium text-foreground">{t("common.signOutEverywhere")}</p>
              <p className="text-xs text-muted-foreground">{t("profile.signOutAllBody")}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmAll(true)}
              leftIcon={<LogOutIcon className="h-4 w-4" />}
            >
              {t("common.signOutEverywhere")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={t("common.signOutEverywhere")}
        description={t("profile.signOutAllBody")}
        confirmLabel={t("common.signOutEverywhere")}
        tone="danger"
        onConfirm={() => signOut({ everywhere: true })}
      />

      {/* Footer credit; quiet. */}
      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
        <Badge tone="neutral" variant="outline">Pharmy</Badge>
      </p>
    </div>
  );
}
