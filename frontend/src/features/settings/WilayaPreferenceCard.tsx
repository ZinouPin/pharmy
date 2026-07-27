/**
 * Wilaya preference card — the patient's single default wilaya, or the
 * pharmacist's multi-wilaya targeting set + pharmacy address, editable
 * in the Profile page.
 *
 * Patients: a single default wilaya, used to preselect the create-request
 * form. Pharmacists: the multi-wilaya set that scopes their feed
 * (server-side filter via _viewer_wilaya_codes) AND the pharmacy
 * address (1–300 chars, multi-line) that flows downstream to the
 * patient YES-response privacy reveal and the navigation-perk Google
 * Maps URL.
 *
 * The card reuses <WilayaMultiSelect> for both. For patients we constrain
 * it to a single selection by replacing the whole list on change; for
 * pharmacists we pass the value through unchanged (the component is
 * multi-select by design). The pharmacist card also carries a free-text
 * address field, both committed with a single Save button.
 */
import { useEffect, useState } from "react";
import { Building2, MapPin } from "lucide-react";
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
import { Field } from "@/components/ui/field";
import { LoadingSpinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import { WilayaMultiSelect } from "@/components/ui/wilaya-multi-select";

/** Mirrors `PHARMACY_ADDRESS_MAX` in `backend/app/schemas/profile.py`. */
const PHARMACY_ADDRESS_MAX = 300;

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
            placeholder={t("profile.wilayaPlaceholder")}
          />
        )}
        <div className="flex justify-end">
          <Button
            onClick={handleSave}
            disabled={!dirty || update.isPending}
            loading={update.isPending}
            size="lg"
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
  const { data } = usePharmacistProfile(role, status);
  const update = useUpdatePharmacistProfile();

  // PUT = full state: both fields are always sent together, so we track
  // them as a pair. The initial values come from the server-rendered
  // profile; the user edits one or both and presses a single Save.
  const [draft, setDraft] = useState<string[] | null>(null);
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const seeded = draft !== null && draftAddress !== null;

  useEffect(() => {
    // Re-seed from the server ONLY on first load (draft === null) so a
    // cross-tab save doesn't clobber an in-progress edit. The address
    // uses the same one-shot seeding — typing in the field pins the
    // draft to the user input.
    if (data && draft === null) setDraft(data.wilaya_codes);
    if (data && draftAddress === null) setDraftAddress(data.pharmacy_address);
  }, [data, draft, draftAddress]);

  const currentCodes = draft ?? [];
  const serverCodes = data?.wilaya_codes ?? [];
  const currentAddress = draftAddress ?? "";
  const serverAddress = data?.pharmacy_address ?? "";
  const trimmedAddress = currentAddress.trim();
  const codesDirty = !sameSet(currentCodes, serverCodes);
  const addressDirty = currentAddress !== serverAddress;
  const dirty = codesDirty || addressDirty;
  const canSave =
    dirty &&
    !update.isPending &&
    currentCodes.length > 0 &&
    trimmedAddress.length > 0 &&
    trimmedAddress.length <= PHARMACY_ADDRESS_MAX;

  function handleSave() {
    if (!canSave) return;
    update.mutate(
      {
        wilaya_codes: currentCodes,
        pharmacy_address: trimmedAddress,
      },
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
        <p className="text-xs text-muted-foreground">
          {t("profile.pharmacistWilayaHint")}
        </p>
        {!seeded ? (
          <div className="flex h-9 items-center">
            <LoadingSpinner size="sm" />
          </div>
        ) : (
          <WilayaMultiSelect
            value={currentCodes}
            onChange={setDraft}
            label={t("profile.wilayaTitle")}
            placeholder={t("profile.wilayaPlaceholder")}
            required
          />
        )}
        <Field
          label={t("profile.pharmacistAddressLabel")}
          hint={t("profile.pharmacistAddressHint")}
          required
          error={
            trimmedAddress.length > PHARMACY_ADDRESS_MAX
              ? t("profile.addressTooLong", { max: PHARMACY_ADDRESS_MAX })
              : undefined
          }
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              invalid={invalid}
              aria-describedby={describedBy}
              size="lg"
              maxLength={PHARMACY_ADDRESS_MAX}
              placeholder={t("profile.addressPlaceholder")}
              startIcon={<Building2 className="h-5 w-5" />}
              value={currentAddress}
              onChange={(e) => setDraftAddress(e.target.value)}
              disabled={!seeded}
              data-testid="pharmacist-address-input"
            />
          )}
        </Field>
        <div className="flex justify-end">
          <Button
            onClick={handleSave}
            disabled={!canSave}
            loading={update.isPending}
            size="lg"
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
