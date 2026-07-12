/**
 * Wilaya preference card — the patient's single default wilaya, or the
 * pharmacist's multi-wilaya targeting set, editable in the Profile page.
 *
 * Patients: a single default wilaya, used to preselect the create-request
 * form. Pharmacists: the multi-wilaya set that scopes their feed
 * (server-side filter via _viewer_wilaya_codes).
 *
 * The card reuses <WilayaMultiSelect> for both. For patients we constrain
 * it to a single selection by replacing the whole list on change; for
 * pharmacists we pass the value through unchanged (the component is
 * multi-select by design).
 */
import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/auth";
import { useI18n } from "@/i18n";
import {
  usePatientProfile,
  usePharmacistProfile,
  useUpdatePatientProfile,
  useUpdatePharmacistProfile,
} from "@/hooks/useProfile";
import { findWilaya, useWilayas } from "@/lib/algeria";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/spinner";
import { WilayaMultiSelect } from "@/components/ui/wilaya-multi-select";

export function WilayaPreferenceCard() {
  const { role } = useAuth();

  if (role === "patient") return <PatientWilayaCard />;
  if (role === "pharmacist") return <PharmacistWilayaCard />;
  // Admins (and any unexpected role) don't have a wilaya preference.
  return null;
}

/* -------------------------------- Patient -------------------------------- */

function PatientWilayaCard() {
  const { t } = useI18n();
  const { role } = useAuth();
  const { wilayas } = useWilayas();
  const { data, isLoading } = usePatientProfile(role);
  const update = useUpdatePatientProfile();

  // Local edit state, seeded from the server. We keep the unsaved value here
  // so the Save button is the explicit commit (matches the form pattern
  // elsewhere), and the user can cancel by navigating away.
  const [draft, setDraft] = useState<string | null>(null);
  const seeded = draft !== null || !isLoading;

  // Re-seed if the server value changes after the initial load (e.g. another
  // tab saved). Once the user has started editing (draft !== null), we don't
  // clobber their in-progress selection.
  useEffect(() => {
    if (draft === null && data) setDraft(data.default_wilaya_code);
  }, [data, draft]);

  const current = draft ?? null;
  const serverValue = data?.default_wilaya_code ?? null;
  const dirty = current !== serverValue;

  function handleSave() {
    if (!dirty || draft === null) return;
    update.mutate(
      { default_wilaya_code: draft },
      {
        onSuccess: () => toast.success(t("profile.saved")),
        onError: () => toast.error(t("profile.saveFailed")),
      },
    );
  }

  const selected = current ? [current] : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" aria-hidden />
          {t("profile.wilayaTitle")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-xs text-muted-foreground">{t("profile.patientWilayaHint")}</p>
        {!seeded ? (
          <div className="flex h-9 items-center">
            <LoadingSpinner size="sm" />
          </div>
        ) : (
          <WilayaMultiSelect
            value={selected}
            // Patient = single selection: replace the list rather than append.
            onChange={(codes) => setDraft(codes[codes.length - 1] ?? null)}
            label={t("profile.wilayaTitle")}
            hint={
              current
                ? findWilaya(wilayas, current)?.name_fr ?? current
                : t("profile.notSet")
            }
            placeholder="Search by wilaya..."
          />
        )}
        <div className="flex justify-end">
          <Button
            onClick={handleSave}
            disabled={!dirty || update.isPending}
            loading={update.isPending}
            size="sm"
          >
            {t("profile.save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/* ------------------------------- Pharmacist ------------------------------ */

function PharmacistWilayaCard() {
  const { t } = useI18n();
  const { role, status } = useAuth();
  const { data, isLoading } = usePharmacistProfile(role, status);
  const update = useUpdatePharmacistProfile();

  const [draft, setDraft] = useState<string[] | null>(null);
  const seeded = draft !== null || !isLoading;

  useEffect(() => {
    if (draft === null && data) setDraft(data.wilaya_codes);
  }, [data, draft]);

  const current = draft ?? [];
  const serverValue = data?.wilaya_codes ?? [];
  const dirty = !sameSet(current, serverValue);

  function handleSave() {
    if (!dirty || draft === null || draft.length === 0) return;
    update.mutate(
      { wilaya_codes: draft },
      {
        onSuccess: () => toast.success(t("profile.saved")),
        onError: () => toast.error(t("profile.saveFailed")),
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" aria-hidden />
          {t("profile.wilayaTitle")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-xs text-muted-foreground">{t("profile.pharmacistWilayaHint")}</p>
        {!seeded ? (
          <div className="flex h-9 items-center">
            <LoadingSpinner size="sm" />
          </div>
        ) : (
          <WilayaMultiSelect
            value={current}
            onChange={setDraft}
            label={t("profile.wilayaTitle")}
            placeholder="Search by wilaya..."
            required
          />
        )}
        <div className="flex justify-end">
          <Button
            onClick={handleSave}
            disabled={!dirty || update.isPending || current.length === 0}
            loading={update.isPending}
            size="sm"
          >
            {t("profile.save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Order-independent equality for two code lists. */
function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  return b.every((c) => sa.has(c));
}
