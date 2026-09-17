import { useCallback, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Crosshair,
  MapPin,
  Navigation,
  PhoneOff,
  Phone,
  Search,
  Store,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { GpsLocationDialog } from "@/features/admin/GpsLocationDialog";
import { formatWilayaCodes, useWilayas } from "@/lib/algeria";
import {
  useAdminPharmacies,
  useClientFilter,
  useGrantPhonePerk,
  useRevokePhonePerk,
  useGrantNavigationPerk,
  useRevokeNavigationPerk,
} from "@/hooks/useAdmin";
import { useI18n } from "@/i18n";
import { USER_STATUS_META } from "@/lib/domain";
import type { PharmacyAdmin } from "@/types/domain";

const PAGE_SIZE = 10;

/** Admin pharmacies & phone-perk management page — /admin/pharmacies */
export function AdminPharmaciesPage() {
  const { t } = useI18n();
  const { wilayas } = useWilayas();
  const [search, setSearch] = useState("");
  const [perkFilter, setPerkFilter] = useState<boolean | undefined>(undefined);
  const [navPerkFilter, setNavPerkFilter] = useState<boolean | undefined>(undefined);
  const [offset, setOffset] = useState(0);

  const { data: pharmacies, isLoading, isError, refetch } = useAdminPharmacies({
    perk: perkFilter,
    navigationPerk: navPerkFilter,
    limit: PAGE_SIZE,
    offset,
  });

  const filtered = useClientFilter(pharmacies, search, "name", "phone", "pharmacy_name");

  const grant = useGrantPhonePerk();
  const revoke = useRevokePhonePerk();
  const grantNav = useGrantNavigationPerk();
  const revokeNav = useRevokeNavigationPerk();

  const [pendingAction, setPendingAction] = useState<{
    type: "grant" | "revoke" | "grantNav" | "revokeNav";
    pharmacy: PharmacyAdmin;
  } | null>(null);
  const [gpsPharmacy, setGpsPharmacy] = useState<PharmacyAdmin | null>(null);

  const resetOffset = useCallback(() => setOffset(0), []);

  const handlePerkChange = useCallback(
    (val: string) => {
      setPerkFilter(val === "" ? undefined : val === "true");
      resetOffset();
    },
    [resetOffset],
  );

  const handleNavPerkChange = useCallback(
    (val: string) => {
      setNavPerkFilter(val === "" ? undefined : val === "true");
      resetOffset();
    },
    [resetOffset],
  );

  const confirmAction = () => {
    if (!pendingAction) return;
    const { type, pharmacy } = pendingAction;
    const fn =
      type === "grant"
        ? grant.mutateAsync
        : type === "revoke"
          ? revoke.mutateAsync
          : type === "grantNav"
            ? grantNav.mutateAsync
            : revokeNav.mutateAsync;
    void fn(pharmacy.user_id).then(() => setPendingAction(null));
  };

  const hasMore = pharmacies && pharmacies.length === PAGE_SIZE;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.pharmacies.title")}
        description={t("admin.pharmacies.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <Input
            type="search"
            className="flex-1"
            size="sm"
            startIcon={<Search className="h-4 w-4" />}
            placeholder={t("admin.pharmacies.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search pharmacies"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("admin.pharmacies.perkFilterLabel")}</label>
            <Select
              selectSize="sm"
              className="w-auto min-w-[120px]"
              value={perkFilter === undefined ? "" : String(perkFilter)}
              onChange={(e) => handlePerkChange(e.target.value)}
              aria-label={t("admin.pharmacies.perkFilterLabel")}
            >
              <option value="">{t("admin.pharmacies.all")}</option>
              <option value="true">{t("admin.pharmacies.grantedOnly")}</option>
              <option value="false">{t("admin.pharmacies.revokedOnly")}</option>
            </Select>
            <label className="ml-2 text-xs font-medium text-muted-foreground">{t("admin.pharmacies.navPerkFilterLabel")}</label>
            <Select
              selectSize="sm"
              className="w-auto min-w-[120px]"
              value={navPerkFilter === undefined ? "" : String(navPerkFilter)}
              onChange={(e) => handleNavPerkChange(e.target.value)}
              aria-label={t("admin.pharmacies.navPerkFilterLabel")}
            >
              <option value="">{t("admin.pharmacies.all")}</option>
              <option value="true">{t("admin.pharmacies.grantedOnly")}</option>
              <option value="false">{t("admin.pharmacies.revokedOnly")}</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* List */}
      {isLoading && !pharmacies ? (
        <PharmaciesSkeleton />
      ) : isError ? (
        <ErrorState
          description="We couldn't load the pharmacy list."
          action={
            <button onClick={() => void refetch()} className="text-sm font-medium text-primary hover:underline">
              Try again
            </button>
          }
        />
      ) : !filtered || filtered.length === 0 ? (
        <EmptyState
          title={search ? t("admin.pharmacies.noResults") : t("admin.pharmacies.emptyTitle")}
          icon={Store}
        />
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm" role="table">
                <thead className="sticky top-0 bg-card border-b border-border">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.pharmacy")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.phone")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Wilayas</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.status")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.perk")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.navPerk")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.pharmacies.gpsColumn")}</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">{t("admin.users.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const statusMeta = USER_STATUS_META[p.status] ?? { labelKey: "admin.users.unknown", tone: "neutral" as const };
                    return (
                      <tr key={p.user_id} className="border-b border-border/60 last:border-b-0 transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{p.pharmacy_name}</div>
                          <div className="text-xs text-muted-foreground">{p.name}</div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{p.phone}</td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {p.wilaya_codes.length > 0 ? (
                            <span className="inline-flex items-center gap-1" title={formatWilayaCodes(wilayas, p.wilaya_codes)}>
                              <MapPin className="h-3 w-3" aria-hidden />
                              {p.wilaya_codes.length === 1
                                ? formatWilayaCodes(wilayas, p.wilaya_codes)
                                : `${p.wilaya_codes.length} wilayas`}
                            </span>
                          ) : (
                            <span className="italic">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={statusMeta.tone} variant="soft">{t(statusMeta.labelKey)}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={p.phone_perk_granted ? "success" : "neutral"}
                            variant="soft"
                          >
                            {p.phone_perk_granted ? t("admin.pharmacies.granted") : t("admin.pharmacies.revoked")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={p.navigation_perk_granted ? "success" : "neutral"}
                            variant="soft"
                          >
                            <Navigation className="mr-1 inline h-3 w-3" aria-hidden />
                            {p.navigation_perk_granted ? t("admin.pharmacies.granted") : t("admin.pharmacies.revoked")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          {p.gps_latitude !== null && p.gps_longitude !== null ? (
                            <span className="font-mono text-xs text-foreground">
                              {p.gps_latitude.toFixed(4)}, {p.gps_longitude.toFixed(4)}
                            </span>
                          ) : (
                            <span className="text-xs italic text-muted-foreground">
                              {t("admin.pharmacies.gpsUnset")}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`${t("admin.pharmacies.gpsSetAction")}: ${p.pharmacy_name}`}
                              disabled={p.status !== "approved"}
                              onClick={() => setGpsPharmacy(p)}
                            >
                              <Crosshair className="h-4 w-4 text-primary" aria-hidden />
                              <span className="ml-1">{t("admin.pharmacies.gpsSetAction")}</span>
                            </Button>
                            {p.phone_perk_granted ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Revoke phone perk for ${p.pharmacy_name}`}
                                onClick={() => setPendingAction({ type: "revoke", pharmacy: p })}
                              >
                                <PhoneOff className="h-4 w-4 text-danger" aria-hidden />
                                <span className="ml-1">{t("admin.pharmacies.revoke")}</span>
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Grant phone perk for ${p.pharmacy_name}`}
                                disabled={p.status !== "approved"}
                                onClick={() => setPendingAction({ type: "grant", pharmacy: p })}
                              >
                                <Phone className="h-4 w-4 text-success" aria-hidden />
                                <span className="ml-1">{t("admin.pharmacies.grant")}</span>
                              </Button>
                            )}
                            {p.navigation_perk_granted ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Revoke navigation perk for ${p.pharmacy_name}`}
                                onClick={() => setPendingAction({ type: "revokeNav", pharmacy: p })}
                              >
                                <Navigation className="h-4 w-4 text-danger" aria-hidden />
                                <span className="ml-1">{t("admin.pharmacies.revokeNav")}</span>
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Grant navigation perk for ${p.pharmacy_name}`}
                                disabled={p.status !== "approved"}
                                onClick={() => setPendingAction({ type: "grantNav", pharmacy: p })}
                              >
                                <Navigation className="h-4 w-4 text-success" aria-hidden />
                                <span className="ml-1">{t("admin.pharmacies.grantNav")}</span>
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Pagination */}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              Showing {offset + 1}–{offset + filtered.length}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Previous
              </Button>
              {hasMore ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOffset((o) => o + PAGE_SIZE)}
                >
                  Next
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
            </div>
          </div>
        </>
      )}

      {/* Grant confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "grant"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.pharmacies.grantConfirmTitle")}
        description={t("admin.pharmacies.grantConfirmBody")}
        confirmLabel={t("admin.pharmacies.grant")}
        tone="success"
        loading={grant.isPending}
        onConfirm={confirmAction}
      />

      {/* Revoke confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "revoke"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.pharmacies.revokeConfirmTitle")}
        description={t("admin.pharmacies.revokeConfirmBody")}
        confirmLabel={t("admin.pharmacies.revoke")}
        tone="danger"
        loading={revoke.isPending}
        onConfirm={confirmAction}
      />

      {/* Grant navigation perk confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "grantNav"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.pharmacies.grantNavConfirmTitle")}
        description={t("admin.pharmacies.grantNavConfirmBody")}
        confirmLabel={t("admin.pharmacies.grantNav")}
        tone="success"
        loading={grantNav.isPending}
        onConfirm={confirmAction}
      />

      {/* Revoke navigation perk confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "revokeNav"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.pharmacies.revokeNavConfirmTitle")}
        description={t("admin.pharmacies.revokeNavConfirmBody")}
        confirmLabel={t("admin.pharmacies.revokeNav")}
        tone="danger"
        loading={revokeNav.isPending}
        onConfirm={confirmAction}
      />

      {/* Admin GPS editor (map picker lazy-loads Leaflet on open) */}
      <GpsLocationDialog pharmacy={gpsPharmacy} onClose={() => setGpsPharmacy(null)} />
    </div>
  );
}

function PharmaciesSkeleton() {
  return (
    <Card>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border">
            <tr>
              {["Pharmacy", "Email", "Status", "Perk", "Actions"].map((h) => (
                <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 5 }).map((_, i) => (
              <tr key={i} className="border-b border-border/60">
                {Array.from({ length: 5 }).map((_, j) => (
                  <td key={j} className="px-4 py-3">
                    <Skeleton className="h-4 w-full max-w-[120px]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
