import { Suspense, lazy, useMemo, useState } from "react";
import { Clock, MapPin, Pencil, Plus, Power, PowerOff } from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { GpsPoint } from "@/features/admin/GpsMapPicker";
import { OpenServiceScheduleDialog } from "@/features/admin/OpenServiceScheduleDialog";
import {
  useAdminOpenEntries,
  useDisableOpenEntry,
  useSaveOpenEntry,
} from "@/hooks/useOpenServices";
import type { OpenEntryAdmin, OpenEntryKind } from "@/api/openServices";
import { toHttpError } from "@/api/client";
import { useWilayas } from "@/lib/algeria";
import { cn } from "@/lib/cn";
import { useI18n } from "@/i18n";

// Leaflet (~150KB) loads only when an admin opens the entry dialog.
const GpsMapPicker = lazy(() =>
  import("@/features/admin/GpsMapPicker").then((m) => ({ default: m.GpsMapPicker })),
);

type Tab = OpenEntryKind;

const TABS: { key: Tab; labelKey: string }[] = [
  { key: "dentist", labelKey: "openServices.adminTabDentists" },
  { key: "doctor", labelKey: "openServices.adminTabDoctors" },
  { key: "clinic", labelKey: "openServices.adminTabClinics" },
];

/**
 * Admin Open Services console — route /admin/open-services.
 *
 * Kind-tabbed management for dentists/doctors/clinics: create, edit
 * (visible address and GPS independently), open toggle, soft-disable.
 * Pharmacy GPS stays on the existing Pharmacies page — this section
 * never touches pharmacy administration.
 */
export function AdminOpenServicesPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("dentist");
  const [editing, setEditing] = useState<OpenEntryAdmin | "new" | null>(null);
  const [disabling, setDisabling] = useState<OpenEntryAdmin | null>(null);
  const [scheduling, setScheduling] = useState<OpenEntryAdmin | null>(null);
  const disable = useDisableOpenEntry();

  const entriesQuery = useAdminOpenEntries({ kind: tab });
  const entries = useMemo(
    () => (entriesQuery.data ?? []).filter((e) => e.is_active),
    [entriesQuery.data],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("openServices.adminTitle")}
        description={t("openServices.adminSubtitle")}
        actions={
          <Button
            size="sm"
            onClick={() => setEditing("new")}
            leftIcon={<Plus className="h-4 w-4" aria-hidden />}
          >
            {t("openServices.adminNew")}
          </Button>
        }
      />

      <div role="tablist" aria-label={t("openServices.adminTitle")} className="grid w-full grid-cols-3 gap-2">
        {TABS.map((tb) => {
          const selected = tab === tb.key;
          return (
            <button
              key={tb.key}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => setTab(tb.key)}
              className={cn(
                "rounded-card border px-3 py-2.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary/50 bg-primary/5 shadow-sm text-foreground"
                  : "border-border bg-card text-muted-foreground hover:border-primary/30",
              )}
            >
              {t(tb.labelKey)}
            </button>
          );
        })}
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {entriesQuery.isLoading ? (
          <AdminListSkeleton />
        ) : entriesQuery.isError ? (
          <ErrorState
            description={toHttpError(entriesQuery.error).message || t("openServices.adminLoadError")}
            action={
              <button
                onClick={() => void entriesQuery.refetch()}
                className="text-sm font-medium text-primary hover:underline"
              >
                {t("common.retry")}
              </button>
            }
          />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={MapPin}
            title={t("openServices.emptyDentistsTitle")}
            description={undefined}
            action={
              <Button size="sm" onClick={() => setEditing("new")} leftIcon={<Plus className="h-4 w-4" aria-hidden />}>
                {t("openServices.adminNew")}
              </Button>
            }
          />
        ) : (
          entries.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              onEdit={() => setEditing(e)}
              onDisable={() => setDisabling(e)}
              onSchedule={() => setScheduling(e)}
            />
          ))
        )}
      </div>

      <EntryDialog
        key={editing === "new" ? "new" : (editing?.id ?? "closed")}
        tab={tab}
        entry={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      {scheduling ? (
        <OpenServiceScheduleDialog
          key={scheduling.id}
          entry={scheduling}
          open
          onClose={() => setScheduling(null)}
        />
      ) : null}
      <ConfirmDialog
        open={disabling !== null}
        onOpenChange={(o) => {
          if (!o) setDisabling(null);
        }}
        title={t("openServices.adminDeleteTitle")}
        description={t("openServices.adminDeleteBody")}
        confirmLabel={t("openServices.adminDeleteConfirm")}
        tone="danger"
        loading={disable.isPending}
        onConfirm={async () => {
          if (!disabling) return;
          await disable.mutateAsync(disabling.id);
          setDisabling(null);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ row */

function EntryRow({
  entry,
  onEdit,
  onDisable,
  onSchedule,
}: {
  entry: OpenEntryAdmin;
  onEdit: () => void;
  onDisable: () => void;
  onSchedule: () => void;
}) {
  const { t } = useI18n();
  const save = useSaveOpenEntry();
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-foreground">{entry.name}</span>
            <span className="text-xs text-muted-foreground" dir="ltr">{entry.phone}</span>
            <span className="truncate text-xs text-muted-foreground">{entry.address}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone={entry.is_open ? "success" : "neutral"}>
              {entry.is_open ? t("openServices.open") : t("openServices.closed")}
            </Badge>
            {entry.gps_latitude !== null ? (
              <Badge tone="primary" variant="outline">
                GPS
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            role="switch"
            aria-checked={entry.is_open}
            disabled={save.isPending}
            onClick={() =>
              save.mutate({
                mode: "update",
                id: entry.id,
                payload: { is_open: !entry.is_open },
              })
            }
            className={cn(
              "inline-flex items-center gap-1.5 rounded-button border px-3 py-1.5 text-xs font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "disabled:opacity-50",
              entry.is_open
                ? "border-success bg-success/10 text-success"
                : "border-border text-muted-foreground hover:border-muted-foreground/40",
            )}
          >
            {entry.is_open ? (
              <Power className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <PowerOff className="h-3.5 w-3.5" aria-hidden />
            )}
            {entry.is_open ? t("openServices.open") : t("openServices.closed")}
          </button>
          <Button size="sm" variant="outline" onClick={onEdit} leftIcon={<Pencil className="h-3.5 w-3.5" aria-hidden />}>
            {t("openServices.adminEdit")}
          </Button>
          <Button size="sm" variant="outline" onClick={onSchedule} leftIcon={<Clock className="h-3.5 w-3.5" aria-hidden />}>
            {t("openServices.hoursTitle")}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDisable} leftIcon={<PowerOff className="h-3.5 w-3.5" aria-hidden />}>
            {t("openServices.adminDelete")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function AdminListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden data-testid="admin-open-services-skeleton">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="rounded-card border border-border bg-card p-4">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="mt-2 h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- dialog */

/** Parse GPS text fields; null when blank (no GPS) or invalid. */
function parseGpsPoint(latText: string, lngText: string): GpsPoint | null {
  if (latText.trim() === "" && lngText.trim() === "") return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

interface EntryForm {
  name: string;
  phone: string;
  specialty: string;
  clinic_name: string;
  description: string;
  address: string;
  wilaya: string;
  is_open: boolean;
}

function EntryDialog({
  tab,
  entry,
  open,
  onClose,
}: {
  tab: Tab;
  entry: OpenEntryAdmin | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { wilayas } = useWilayas();
  const save = useSaveOpenEntry();
  const [form, setForm] = useState<EntryForm | null>(null);
  // GPS text fields are the single source of truth (remount-per-target
  // keeps them fresh): map picks write here, typing here moves the map.
  const [latText, setLatText] = useState(
    entry?.gps_latitude != null ? String(entry.gps_latitude) : "",
  );
  const [lngText, setLngText] = useState(
    entry?.gps_longitude != null ? String(entry.gps_longitude) : "",
  );
  const [formError, setFormError] = useState<string | null>(null);

  const draft: EntryForm =
    form ??
    (entry
      ? {
          name: entry.name,
          phone: entry.phone,
          specialty: entry.specialty ?? "",
          clinic_name: entry.clinic_name ?? "",
          description: entry.description ?? "",
          address: entry.address,
          wilaya: entry.wilaya_code,
          is_open: entry.is_open,
        }
      : {
          name: "",
          phone: "",
          specialty: "",
          clinic_name: "",
          description: "",
          address: "",
          wilaya: "",
          is_open: false,
        });
  const coordsTyped = latText.trim() !== "" || lngText.trim() !== "";
  const gps: GpsPoint | null = parseGpsPoint(latText, lngText);
  const coordsValid = !coordsTyped || gps !== null;

  function patch(p: Partial<EntryForm>) {
    setForm({ ...draft, ...p });
    setFormError(null);
  }

  function handleSubmit() {
    if (!draft.name.trim() || !draft.phone.trim() || !draft.address.trim() || !draft.wilaya) {
      setFormError(t("openServices.formIncomplete"));
      return;
    }
    if (coordsTyped && !coordsValid) {
      setFormError(t("openServices.formBadGps"));
      return;
    }
    const payload = {
      kind: tab,
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      specialty: draft.specialty.trim() || null,
      clinic_name: draft.clinic_name.trim() || null,
      description: draft.description.trim() || null,
      address: draft.address.trim(),
      gps_latitude: gps?.lat ?? null,
      gps_longitude: gps?.lng ?? null,
      wilaya_code: draft.wilaya,
      is_open: draft.is_open,
    };
    if (entry) {
      save.mutate(
        { mode: "update", id: entry.id, payload },
        { onSuccess: () => onClose() },
      );
    } else {
      save.mutate(
        { mode: "create", payload },
        { onSuccess: () => onClose() },
      );
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setForm(null);
          setFormError(null);
          onClose();
        }
      }}
    >
      <DialogContent
        title={entry ? t("openServices.adminEdit") : t("openServices.adminNew")}
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              {t("openServices.adminNameLabel")}
              <Input value={draft.name} maxLength={200} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              {t("openServices.adminPhoneLabel")}
              <Input value={draft.phone} maxLength={32} dir="ltr" onChange={(e) => patch({ phone: e.target.value })} />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              {t("openServices.adminSpecialtyLabel")}
              <Input value={draft.specialty} maxLength={200} onChange={(e) => patch({ specialty: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              {t("openServices.adminClinicNameLabel")}
              <Input value={draft.clinic_name} maxLength={200} onChange={(e) => patch({ clinic_name: e.target.value })} />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            {t("openServices.adminDescriptionLabel")}
            <Textarea value={draft.description} rows={2} maxLength={2000} onChange={(e) => patch({ description: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            {t("openServices.adminAddressLabel")}
            <Textarea value={draft.address} rows={2} maxLength={300} onChange={(e) => patch({ address: e.target.value })} />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              {t("openServices.adminWilayaLabel")}
              <Select value={draft.wilaya} onChange={(e) => patch({ wilaya: e.target.value })}>
                <option value="">{t("openServices.wilayaPlaceholder")}</option>
                {wilayas.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.code} — {w.name_fr}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-end pb-1">
              <button
                type="button"
                role="switch"
                aria-checked={draft.is_open}
                onClick={() => patch({ is_open: !draft.is_open })}
                className={cn(
                  "inline-flex items-center gap-2 rounded-input border px-3 py-2 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  draft.is_open
                    ? "border-success bg-success/10 text-success"
                    : "border-border text-muted-foreground",
                )}
              >
                {draft.is_open ? (
                  <Power className="h-4 w-4" aria-hidden />
                ) : (
                  <PowerOff className="h-4 w-4" aria-hidden />
                )}
                {draft.is_open ? t("openServices.open") : t("openServices.closed")}
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t("openServices.adminGpsLabel")}
            </span>
            <div className="grid grid-cols-2 gap-2" dir="ltr">
              <label htmlFor="entry-gps-lat" className="flex flex-col gap-1 text-xs text-muted-foreground">
                Latitude
                <Input
                  id="entry-gps-lat"
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  placeholder="36.71"
                  value={latText}
                  onChange={(e) => {
                    setLatText(e.target.value);
                    setFormError(null);
                  }}
                />
              </label>
              <label htmlFor="entry-gps-lng" className="flex flex-col gap-1 text-xs text-muted-foreground">
                Longitude
                <Input
                  id="entry-gps-lng"
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  placeholder="3.06"
                  value={lngText}
                  onChange={(e) => {
                    setLngText(e.target.value);
                    setFormError(null);
                  }}
                />
              </label>
            </div>
            <Suspense fallback={<Skeleton className="h-64 w-full" />}>
              <GpsMapPicker
                value={gps}
                onChange={(p) => {
                  setLatText(String(p.lat));
                  setLngText(String(p.lng));
                  setFormError(null);
                }}
              />
            </Suspense>
            {gps ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() => {
                  setLatText("");
                  setLngText("");
                }}
              >
                {t("openServices.adminClearGps")}
              </Button>
            ) : null}
          </div>
          {formError ? (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={handleSubmit} loading={save.isPending}>
            {t("openServices.adminSave")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
