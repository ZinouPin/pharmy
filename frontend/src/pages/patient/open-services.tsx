import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Crosshair, Search, Stethoscope, UserRound } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  OpenEntryCard,
  OpenPharmacyCard,
} from "@/features/openServices/OpenServiceCards";
import {
  useOpenServicesEntries,
  useOpenServicesPharmacies,
  usePatientLocation,
} from "@/hooks/useOpenServices";
import type { OpenEntryPatient, OpenPharmacy } from "@/api/openServices";
import { usePatientProfile } from "@/hooks/useProfile";
import { useAuth } from "@/auth";
import { useWilayas } from "@/lib/algeria";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

type Tab = "pharmacies" | "dentists" | "doctors";

/**
 * Patient Open Services directory — route /patient/open-services.
 *
 * Three tabs, one coherent feature: effectively-open pharmacies in the
 * selected wilaya (presence + manual flag, nearest-first with opt-in
 * location), plus admin-curated open dentists and doctors/clinics.
 * Read-only: name / phone / visible address only — no coordinates
 * ever reach this page (the API types don't carry them).
 */
export function PatientOpenServicesPage() {
  const { t } = useI18n();
  const { wilayas } = useWilayas();
  const { role } = useAuth();
  const [tab, setTab] = useState<Tab>("pharmacies");
  const [wilaya, setWilaya] = useState("");
  const [search, setSearch] = useState("");
  const location = usePatientLocation();

  // Preselect the patient's saved default wilaya once (one-shot: never
  // clobbers a user choice — the touched ref pins the field to user
  // input after the first manual edit).
  const profile = usePatientProfile(role);
  const touchedWilaya = useRef(false);
  useEffect(() => {
    const saved = profile.data?.default_wilaya_code;
    if (!touchedWilaya.current && wilaya === "" && saved) {
      setWilaya(saved);
    }
  }, [profile.data, wilaya]);

  // Stable filter objects for React Query keys (fresh object identity
  // per render would discard cached data — see the operations page
  // query-key-stability fix).
  const coords = useMemo(
    () =>
      location.status === "granted" && location.coords
        ? {
            patientLatitude: location.coords.latitude,
            patientLongitude: location.coords.longitude,
          }
        : {},
    [location.status, location.coords],
  );
  const trimmedSearch = search.trim() || undefined;
  const pharmacyFilters = useMemo(
    () => ({ wilaya, search: trimmedSearch, ...coords }),
    // `trimmedSearch` is derived from `search` each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wilaya, search, coords],
  );
  const dentistFilters = useMemo(
    () => ({ kind: "dentist" as const, wilaya, search: trimmedSearch, ...coords }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wilaya, search, coords],
  );
  const doctorFilters = useMemo(
    () => ({ wilaya, search: trimmedSearch, ...coords }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wilaya, search, coords],
  );

  const hasWilaya = wilaya !== "";
  const pharmaciesQuery = useOpenServicesPharmacies(
    pharmacyFilters,
    tab === "pharmacies" && hasWilaya,
  );
  const dentistsQuery = useOpenServicesEntries(
    dentistFilters,
    tab === "dentists" && hasWilaya,
  );
  // Doctors tab covers doctors AND clinics (two kinds, one tab).
  const doctorsQuery = useOpenServicesEntries(
    doctorFilters,
    tab === "doctors" && hasWilaya,
  );
  const doctorsAndClinics = useMemo(
    () =>
      (doctorsQuery.data ?? []).filter(
        (e) => e.kind === "doctor" || e.kind === "clinic",
      ),
    [doctorsQuery.data],
  );

  const tabs: { key: Tab; label: string; icon: typeof Building2 }[] = [
    { key: "pharmacies", label: t("openServices.tabPharmacies"), icon: Building2 },
    { key: "dentists", label: t("openServices.tabDentists"), icon: Stethoscope },
    { key: "doctors", label: t("openServices.tabDoctors"), icon: UserRound },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("openServices.title")}
        description={t("openServices.subtitle")}
      />

      <div
        role="tablist"
        aria-label={t("openServices.title")}
        className="grid w-full grid-cols-3 gap-2"
      >
        {tabs.map((tb) => {
          const selected = tab === tb.key;
          const Icon = tb.icon;
          return (
            <button
              key={tb.key}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => setTab(tb.key)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-card border px-2 py-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary/50 bg-primary/5 shadow-sm"
                  : "border-border bg-card hover:border-primary/30 hover:shadow-sm",
              )}
            >
              <Icon
                className={cn(
                  "h-5 w-5",
                  selected ? "text-primary" : "text-muted-foreground",
                )}
                aria-hidden
              />
              <span className="text-center text-xs font-medium leading-tight text-foreground sm:text-sm">
                {tb.label}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 rounded-card border border-border bg-card p-4 shadow-sm">
        <label className="flex flex-col gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <span>{t("openServices.wilayaLabel")}</span>
          <Select
            value={wilaya}
            onChange={(e) => {
              touchedWilaya.current = true;
              setWilaya(e.target.value);
            }}
            aria-label={t("openServices.wilayaLabel")}
          >
            <option value="">{t("openServices.wilayaPlaceholder")}</option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {w.code} — {w.name_fr}
              </option>
            ))}
          </Select>
        </label>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("openServices.searchPlaceholder")}
          aria-label={t("openServices.searchPlaceholder")}
          startIcon={<Search className="h-5 w-5" />}
        />
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={location.request}
            disabled={location.status === "locating" || location.status === "granted"}
            leftIcon={<Crosshair className="h-4 w-4" aria-hidden />}
          >
            {location.status === "locating"
              ? t("openServices.locating")
              : t("openServices.useMyLocation")}
          </Button>
          {location.status === "denied" || location.status === "unavailable" ? (
            <p className="text-xs text-muted-foreground" role="status">
              {location.status === "denied"
                ? t("openServices.locationDenied")
                : t("openServices.locationUnavailable")}
            </p>
          ) : null}
        </div>
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {!hasWilaya ? (
          <EmptyState
            icon={Building2}
            title={t("openServices.selectWilayaFirst")}
            description={undefined}
          />
        ) : tab === "pharmacies" ? (
          <PharmacyResults
            isLoading={pharmaciesQuery.isLoading}
            items={pharmaciesQuery.data ?? []}
          />
        ) : tab === "dentists" ? (
          <EntryResults
            isLoading={dentistsQuery.isLoading}
            items={dentistsQuery.data ?? []}
            emptyTitle={t("openServices.emptyDentistsTitle")}
            emptyBody={t("openServices.emptyDentistsBody")}
          />
        ) : (
          <EntryResults
            isLoading={doctorsQuery.isLoading}
            items={doctorsAndClinics}
            emptyTitle={t("openServices.emptyDoctorsTitle")}
            emptyBody={t("openServices.emptyDoctorsBody")}
          />
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- pieces */

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden data-testid="open-services-skeleton">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="rounded-card border border-border bg-card p-4">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="mt-2 h-4 w-1/3" />
          <Skeleton className="mt-2 h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}

function CountLine({ count }: { count: number }) {
  const { t } = useI18n();
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      {t("openServices.showingCount", { count })}
    </p>
  );
}

function PharmacyResults({
  isLoading,
  items,
}: {
  isLoading: boolean;
  items: OpenPharmacy[];
}) {
  const { t } = useI18n();
  if (isLoading) return <ListSkeleton />;
  if (items.length === 0) {
    return (
      <EmptyState
        icon={Building2}
        title={t("openServices.emptyPharmaciesTitle")}
        description={t("openServices.emptyPharmaciesBody")}
      />
    );
  }
  return (
    <>
      <CountLine count={items.length} />
      {items.map((p) => (
        <OpenPharmacyCard key={`${p.pharmacy_name}-${p.pharmacy_address}`} pharmacy={p} />
      ))}
    </>
  );
}

function EntryResults({
  isLoading,
  items,
  emptyTitle,
  emptyBody,
}: {
  isLoading: boolean;
  items: OpenEntryPatient[];
  emptyTitle: string;
  emptyBody: string;
}) {
  if (isLoading) return <ListSkeleton />;
  if (items.length === 0) {
    return <EmptyState icon={Stethoscope} title={emptyTitle} description={emptyBody} />;
  }
  return (
    <>
      <CountLine count={items.length} />
      {items.map((e) => (
        <OpenEntryCard key={e.id} entry={e} />
      ))}
    </>
  );
}
