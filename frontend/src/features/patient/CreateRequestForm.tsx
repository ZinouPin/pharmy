import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { ArrowRight, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { ProgressBar } from "@/components/ui/progress";
import { ImageDropzone } from "@/components/patient/image-dropzone";
import { RedactionEditor } from "@/components/patient/RedactionEditor";
import { RedactionPreview } from "@/components/patient/RedactionPreview";
import { WilayaMultiSelect } from "@/components/ui/wilaya-multi-select";
import { useCreateRequest } from "@/hooks/usePatientRequests";
import { usePatientProfile } from "@/hooks/useProfile";
import { useRedactPrescription } from "@/hooks/useRedactPrescription";
import { useAuth } from "@/auth";
import { useI18n } from "@/i18n";
import { validateImageFile, MAX_IMAGE_BYTES } from "@/lib/imageValidation";
import { mapUploadError } from "@/lib/uploadErrors";
import type { UploadErrorMessage } from "@/lib/uploadErrors";

/**
 * Zod schema for the create-request form (F3.2).
 *
 * The backend persists a single `description` field (medication name + notes
 * combined — see medication_request_service.py). The schema validates the file
 * in two layers: client-side (type/size) here, and server-side (content sniff)
 * on upload. Exported for unit tests.
 */
const chifaEnum = z.enum(["with", "without"], {
  errorMap: () => ({ message: "Sélectionnez une option de carte Chifa." }),
});

const prescriptionModeEnum = z.enum(["full", "specific"], {
  errorMap: () => ({ message: "Pick a prescription type." }),
});

export const createRequestSchema = z
  .object({
    prescription_mode: prescriptionModeEnum.default("full"),
    description: z
      .string()
      .max(1000, "Notes must be 1000 characters or fewer.")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    image: z
      .custom<File | null>()
      .refine((f): f is File => f instanceof File, "A prescription photo is required.")
      .refine((f) => f instanceof File && f.size > 0, "The selected file is empty.")
      .refine((f) => f instanceof File && f.size <= MAX_IMAGE_BYTES, "Image must be under 10MB."),
    with_chifa: chifaEnum,
    // Wilaya codes the patient picked to diffuse this request to. At
    // least one is required (the request is invisible to pharmacists
    // outside the chosen set, so picking none would be equivalent to
    // throwing the request away).
    wilaya_codes: z
      .array(z.string())
      .min(1, "Pick at least one wilaya.")
      .max(30, "Pick at most 30 wilayas."),
  })
  .superRefine((data, ctx) => {
    if (
      data.prescription_mode === "specific" &&
      !data.description?.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["description"],
        message: "Name the medication you're looking for.",
      });
    }
  });

export type CreateRequestValues = z.input<typeof createRequestSchema>;

export interface CreateRequestFormProps {
  /** Called after a successful create with the new request id (for navigation). */
  onCreated?: (id: string) => void;
}

/** Create-request form (F3.2): validation, drag-drop, camera, progress, cancel. */
export function CreateRequestForm({ onCreated }: CreateRequestFormProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const create = useCreateRequest();
  const { role } = useAuth();
  // The patient's saved default wilaya (if any). Used to preselect the field
  // once on mount; the user can still change it for this specific request.
  const { data: patientProfile } = usePatientProfile(role);
  // Client-side PII redaction. Intercepts the picked file BEFORE it reaches
  // the form: only the redacted File is set into `image`. The original never
  // leaves the browser.
  const redaction = useRedactPrescription();
  const [progress, setProgress] = useState(0);
  const [serverError, setServerError] = useState<UploadErrorMessage | null>(null);
  // A dedicated AbortController per submission so Cancel is precise.
  const [abortRef, setAbortRef] = useState<AbortController | null>(null);
  // Tracks whether the user has manually edited the wilaya field, so the
  // preselect effect doesn't clobber an in-progress selection.
  const userTouchedWilaya = useRef(false);
  // The original file the user picked, kept only so the dropzone renders the
  // redaction UI in place of the picker while redaction runs. NOT uploaded.
  const [pickedOriginal, setPickedOriginal] = useState<File | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<CreateRequestValues>({
    resolver: zodResolver(createRequestSchema),
    defaultValues: {
      prescription_mode: "full",
      description: "",
      image: null,
      with_chifa: undefined,
      wilaya_codes: [],
    },
    mode: "onSubmit",
  });

  const imageFile = watch("image");
  const wilayaCodes = watch("wilaya_codes") ?? [];
  const prescriptionMode = watch("prescription_mode") ?? "full";
  const descriptionValue = watch("description") ?? "";
  // Subscribe to with_chifa once here rather than calling watch() inside JSX,
  // which would create a fresh subscription on every render.
  const withChifa = watch("with_chifa");

  // Preselect the patient's saved default wilaya on first load. We only do
  // this once (when the profile arrives AND the field is still empty AND the
  // user hasn't touched it), so a manual edit always wins. If the patient has
  // no saved default, the field stays empty — current behaviour is preserved.
  useEffect(() => {
    if (userTouchedWilaya.current) return;
    const defaultCode = patientProfile?.default_wilaya_code;
    if (defaultCode && wilayaCodes.length === 0) {
      setValue("wilaya_codes", [defaultCode], { shouldValidate: true });
    }
  }, [patientProfile, wilayaCodes.length, setValue]);

  const onFileChange = (file: File | null) => {
    // Clearing (Retake) — reset the redaction flow and the form field together.
    if (!file) {
      redaction.reset();
      setPickedOriginal(null);
      setValue("image", null, { shouldValidate: true });
      return;
    }
    // Client-side pre-validation gives instant feedback on type/size before
    // we spend any CPU on OCR.
    const result = validateImageFile(file);
    if (!result.ok) {
      // Surface the precise client reason; don't start redaction on a bad file.
      setValue("image", file, { shouldValidate: true });
      void trigger("image");
      return;
    }
    // Privacy gate: route the picked file through redaction. Only the
    // redacted File reaches the form's `image` value (via confirm() below);
    // the original is never set into the form and never uploaded.
    setPickedOriginal(file);
    setValue("image", null, { shouldValidate: true });
    redaction.redact(file);
  };

  // Called by the <RedactionEditor> on Confirm. Wraps setValue so the form
  // only ever receives the redacted File (not the original).
  const onConfirmRedaction = (redacted: File) => {
    setValue("image", redacted, { shouldValidate: true });
    // Clear the original FIRST so the dropzone's `file` prop resolves to the
    // redacted File (via `imageFile`). If we cleared it after reset(), there'd
    // be a render where `pickedOriginal` is still set and `redaction.status`
    // is "idle" — the dropzone would render redactionSlot → <RedactionPreview
    // status="idle"> which returns null, so the redacted preview would briefly
    // vanish (the "redacted image disappears on click" bug). Both state
    // updates are batched in the same React 18 transition, so the dropzone
    // transitions directly from editing → showing the redacted File.
    setPickedOriginal(null);
    redaction.reset();
  };

  // While redaction is running, the upload must stay disabled — the form's
  // `image` is still null at that point, but we also gate the submit button
  // explicitly so the UX is clear (the button reads "Analyzing…").
  const redactionBusy =
    redaction.status === "ocr-running" || redaction.status === "redacting";

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    setProgress(0);
    const controller = new AbortController();
    setAbortRef(controller);
    try {
      const created = await create.mutateAsync({
        image: values.image as File,
        description: values.description?.trim() ? values.description.trim() : undefined,
        with_chifa: values.with_chifa === "with",
        // The Zod schema defaults prescription_mode to "full" so it's
        // always defined here. Send it to the backend so the mode
        // survives the round-trip and the pharmacist/patient surfaces
        // can render the right label.
        prescription_mode: values.prescription_mode,
        wilaya_codes: values.wilaya_codes,
        signal: controller.signal,
        onProgress: (p) => setProgress(p.percent),
      });
      onCreated?.(created.id);
    } catch (err) {
      const mapped = mapUploadError(err);
      setServerError(mapped);
    } finally {
      setAbortRef(null);
    }
  });

  const onCancelUpload = () => {
    abortRef?.abort();
    create.cancel();
    setProgress(0);
  };

  const uploading = isSubmitting && progress < 100;
  const processing = isSubmitting && progress >= 100;

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="flex flex-col gap-6"
      noValidate
    >
      {serverError ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-danger/30 bg-danger/5 p-4"
        >
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold text-danger">{serverError.title}</p>
            {serverError.body ? (
              <p className="text-sm text-muted-foreground">{serverError.body}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setServerError(null)}
            aria-label="Dismiss"
            className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ) : null}

      <ImageDropzone
        file={pickedOriginal ?? imageFile ?? null}
        onFileChange={onFileChange}
        label={t("patient.newRequest.imageLabel")}
        hint={t("patient.newRequest.imageHint")}
        error={errors.image?.message}
        previewAlt={t("patient.newRequest.previewAlt")}
        redactionSlot={
          pickedOriginal ? (
            redaction.status === "editing" ? (
              <RedactionEditor
                imageUrl={redaction.originalUrl ?? ""}
                imgW={redaction.imgW}
                imgH={redaction.imgH}
                zones={redaction.zones}
                onChange={redaction.setZones}
                onConfirm={() =>
                  redaction.confirm((redacted) => onConfirmRedaction(redacted))
                }
                onRetake={() => onFileChange(null)}
              />
            ) : (
              <RedactionPreview
                status={redaction.status}
                progress={redaction.progress}
                onRetake={() => onFileChange(null)}
              />
            )
          ) : undefined
        }
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-foreground">
          {t("patient.newRequest.modeLabel")}
        </legend>
        <div
          role="radiogroup"
          className="flex w-full gap-1 rounded-lg border border-border bg-card p-1"
        >
          {(["full", "specific"] as const).map((value) => {
            const selected = prescriptionMode === value;
            return (
              <button
                key={value}
                role="radio"
                type="button"
                aria-checked={selected}
                onClick={() =>
                  setValue("prescription_mode", value, { shouldValidate: true })
                }
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {value === "full"
                  ? t("patient.newRequest.modeFull")
                  : t("patient.newRequest.modeSpecific")}
              </button>
            );
          })}
        </div>
        {errors.prescription_mode ? (
          <p className="text-xs text-danger">{errors.prescription_mode.message}</p>
        ) : null}
      </fieldset>

      {prescriptionMode === "specific" ? (
        <div className="animate-fade-in">
          <Field
            label={t("patient.newRequest.descriptionLabelSpecific")}
            hint={t("patient.newRequest.descriptionHint")}
            error={errors.description?.message}
          >
            {({ id, describedBy, invalid }) => (
              <Textarea
                id={id}
                placeholder={t("patient.newRequest.descriptionPlaceholder")}
                aria-describedby={describedBy}
                invalid={invalid}
                maxLength={1000}
                {...register("description")}
              />
            )}
          </Field>
        </div>
      ) : null}

      <WilayaMultiSelect
        value={wilayaCodes}
        onChange={(codes) => {
          // Mark the field as user-touched so the preselect effect stops
          // overriding an in-progress selection.
          userTouchedWilaya.current = true;
          setValue("wilaya_codes", codes, { shouldValidate: true });
        }}
        label={t("patient.newRequest.wilayaLabel")}
        hint={t("patient.newRequest.wilayaHint")}
        placeholder={t("auth.registerPharmacist.wilayaPlaceholder")}
        required
        error={errors.wilaya_codes?.message}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-foreground">
          {t("patient.newRequest.chifaLabel")}
        </legend>
        <div
          role="radiogroup"
          className="flex w-full gap-1 rounded-lg border border-border bg-card p-1"
        >
          {(["with", "without"] as const).map((value) => {
            const selected = withChifa === value;
            return (
              <button
                key={value}
                role="radio"
                type="button"
                aria-checked={selected}
                onClick={() => setValue("with_chifa", value, { shouldValidate: true })}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {value === "with" ? t("patient.newRequest.chifaWith") : t("patient.newRequest.chifaWithout")}
              </button>
            );
          })}
        </div>
        {errors.with_chifa ? (
          <p className="text-xs text-danger">{errors.with_chifa.message}</p>
        ) : null}
      </fieldset>

      {(uploading || processing) && !serverError ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {processing
                ? t("patient.newRequest.processing")
                : t("patient.newRequest.uploading", { percent: progress })}
            </span>
            {uploading ? (
              <Button type="button" variant="ghost" size="sm" onClick={onCancelUpload}>
                {t("patient.newRequest.cancel")}
              </Button>
            ) : null}
          </div>
          <ProgressBar value={progress} label={t("patient.newRequest.submitting")} />
        </div>
      ) : null}

      <div className="rounded-lg border border-border bg-muted/30 p-4">
        <p className="text-sm text-muted-foreground">{t("patient.newRequest.ttlNotice")}</p>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/patient/requests")}
          disabled={isSubmitting}
          block
          className="sm:w-auto"
        >
          {t("common.cancel")}
        </Button>
        <Button
          type="submit"
          loading={isSubmitting}
          disabled={
            isSubmitting ||
            redactionBusy ||
            !withChifa ||
            wilayaCodes.length === 0 ||
            (prescriptionMode === "specific" && !descriptionValue.trim())
          }
          block
          className="sm:w-auto"
          rightIcon={!isSubmitting ? <ArrowRight className="h-4 w-4" /> : undefined}
        >
          {redactionBusy
            ? t("patient.newRequest.redaction.analyzing")
            : isSubmitting
              ? t("patient.newRequest.submitting")
              : t("patient.newRequest.submit")}
        </Button>
      </div>
    </form>
  );
}
