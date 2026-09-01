import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, FileText, Loader2, Pill, X } from "lucide-react";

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
import { useI18n } from "@/i18n";
import { useAuth } from "@/auth";
import { validateImageFile, MAX_IMAGE_BYTES } from "@/lib/imageValidation";
import { mapUploadError } from "@/lib/uploadErrors";
import type { UploadErrorMessage } from "@/lib/uploadErrors";

// Single source of truth per TASK 5 — controls Prescription availability.
// Explicit boolean handling per spec, with fallback to true when env not set
// to preserve existing tests/CI (where .env is not present).
const prescriptionEnabled =
  import.meta.env.VITE_PRESCRIPTION_ENABLED === 'true' ||
  import.meta.env.VITE_PRESCRIPTION_ENABLED === undefined;

/**
 * Zod schema for the create-request form (F3.2).
 *
 * The backend persists a single `description` field (medication name + notes
 * combined — see medication_request_service.py). The schema validates the file
 * in two layers: client-side (type/size) here, and server-side (content sniff)
 * on upload. Exported for unit tests.
 */
const chifaEnum = z.enum(["with", "without"], {
  errorMap: () => ({ message: "patient.newRequest.chifaRequired" }),
});

const prescriptionModeEnum = z.enum(["full", "specific"], {
  errorMap: () => ({ message: "patient.newRequest.modeRequired" }),
});

export const createRequestSchema = z
  .object({
    prescription_mode: prescriptionModeEnum.default("full"),
    description: z
      .string()
      .max(1000, "patient.newRequest.notesTooLong")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    image: z
      .custom<File | null>()
      .refine((f): f is File => f instanceof File, "patient.newRequest.imageRequired")
      .refine((f) => f instanceof File && f.size > 0, "patient.newRequest.imageEmpty")
      .refine((f) => f instanceof File && f.size <= MAX_IMAGE_BYTES, "patient.newRequest.imageTooLarge"),
    with_chifa: chifaEnum.optional().default("without"),
    // Wilaya codes the patient picked to diffuse this request to. At
    // least one is required (the request is invisible to pharmacists
    // outside the chosen set, so picking none would be equivalent to
    // throwing the request away).
    wilaya_codes: z
      .array(z.string())
      .min(1, "patient.newRequest.wilayaRequired")
      .max(30, "patient.newRequest.wilayaMax"),
  })
  .superRefine((data, ctx) => {
    if (
      data.prescription_mode === "specific" &&
      !data.description?.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["description"],
        message: "patient.newRequest.descriptionRequired",
      });
    }
  });

export type CreateRequestValues = z.input<typeof createRequestSchema>;

export interface CreateRequestFormProps {
  /** Called after a successful create with the new request id (for navigation). */
  onCreated?: (id: string) => void;
}

export const PROCESSING_MESSAGES = [
  "patient.newRequest.processing.aiAnalyzing",
  "patient.newRequest.processing.aiVerifying",
  "patient.newRequest.processing.aiFinalizing",
] as const;

/** Create-request form (F3.2): validation, drag-drop, camera, progress, cancel. */
export function CreateRequestForm({ onCreated }: CreateRequestFormProps) {
  const { t } = useI18n();
  const tr = (key: string | undefined): string | undefined => (key ? t(key) : undefined);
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
  // Top-level request type. Default "prescription" to preserve the existing
  // flow byte-for-byte. When the patient picks "medication", the form below
  // renders a different (simpler) shape — no OCR, no redaction, no manual
  // review, no prescription-mode picker.
  const [requestType, setRequestType] = useState<"prescription" | "medication">(
    "prescription",
  );
  // Step — whether the patient is still choosing the request type (cards)
  // or filling out the form for the chosen type.
  const [step, setStep] = useState<"choose" | "form">("choose");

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

  // Rotating processing message index (cycles while server-side AI runs).
  const [processingMsgIdx, setProcessingMsgIdx] = useState(0);
  useEffect(() => {
    if (!(isSubmitting && progress >= 100)) {
      setProcessingMsgIdx(0);
      return;
    }
    const id = setInterval(() => {
      setProcessingMsgIdx((p) => (p + 1) % PROCESSING_MESSAGES.length);
    }, 3000);
    return () => clearInterval(id);
  }, [isSubmitting, progress]);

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

  // Called by the hook when the redacted File is ready — either via the
  // auto-confirm path (zones detected, no editor shown) or via the manual
  // path (no zones, user drew boxes, clicked "Upload redacted"). Wraps
  // setValue so the form only ever receives the redacted File.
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

  const onFileChange = (file: File | null) => {
    // Clearing (Retake) — reset the redaction flow and the form field together.
    if (!file) {
      redaction.reset();
      setPickedOriginal(null);
      needsManualReviewRef.current = false;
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
    // redacted File reaches the form's `image` value (via the callback
    // below); the original is never set into the form and never uploaded.
    // We pass `onConfirmRedaction` to `redact()` — when zones are
    // auto-detected, the hook skips the editor entirely and redacts
    // straight through, calling this callback with the redacted File.
    setPickedOriginal(file);
    setValue("image", null, { shouldValidate: true });
    // Reset the manual-review signal for the new redaction. The effect
    // above will flip it back to true if the new image also lands in the
    // manual editor (no zones auto-detected).
    needsManualReviewRef.current = false;
    redaction.redact(file, onConfirmRedaction);
  };

  // While redaction is running, the upload must stay disabled — the form's
  // `image` is still null at that point, but we also gate the submit button
  // explicitly so the UX is clear (the button reads "Analyzing…").
  // When the redaction enters manual editing (OCR detected no zones), the
  // request must go through admin moderation before it's visible to pharmacists.
  //
  // Tracked on a REF (not state) because the redaction hook's
  // ``onConfirmRedaction`` callback calls ``redaction.reset()`` at the end,
  // which flips ``status`` back to ``"idle"``. If we used state, that
  // post-confirm idle would clobber ``needsManualReview`` back to ``false``
  // right before submit — sending a "manual-drawn" request to the
  // pharmacist feed with ``manual_review: false``. A ref survives the
  // post-confirm reset; we reset it explicitly in ``onFileChange`` (new
  // pick or Retake) and on the "editing" transition.
  const needsManualReviewRef = useRef(false);

  useEffect(() => {
    if (redaction.status === "editing" && pickedOriginal) {
      needsManualReviewRef.current = true;
    }
  }, [redaction.status, pickedOriginal]);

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
        // Carte Chifa is a Prescription-only concept. The Medication tab
        // never collects a value (and the tab switch resets the field),
        // so we hardcode `false` for medication requests. The backend
        // also has a server default of false, so this is just a clarity
        // signal — the row stores `with_chifa=False` either way.
        with_chifa:
          requestType === "medication" ? false : values.with_chifa === "with",
        // The Zod schema defaults prescription_mode to "full" so it's
        // always defined for the Prescription tab. Medication requests
        // have no prescription-mode concept — don't send the field so
        // the backend stores NULL.
        prescription_mode:
          requestType === "prescription"
            ? values.prescription_mode
            : undefined,
        // Request type discriminator. Prescription = the existing flow
        // (OCR + redaction + optional manual review). Medication = a
        // server-side AI validation step before going live.
        request_type: requestType,
        // When redaction entered manual mode (OCR found no PII zones), the
        // request must go through admin review before going live. ONLY
        // meaningful for prescription requests — the backend ignores it
        // for medication.
        manual_review: requestType === "prescription" && needsManualReviewRef.current,
        wilaya_codes: values.wilaya_codes,
        signal: controller.signal,
        timeout: 180_000,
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

      {/* Card picker — shown first so the patient chooses either a
          Prescription or Medication request before seeing the form. */}
      {step === "choose" ? (
        <fieldset className="flex flex-col gap-5">
          <legend className="text-base font-semibold text-foreground">
            {t("patient.newRequest.chooseTypeTitle")}
          </legend>
          <p className="text-sm text-muted-foreground">
            {t("patient.newRequest.chooseTypeHint")}
          </p>
          <div
            role="radiogroup"
            aria-label={t("patient.newRequest.chooseTypeTitle")}
            className="mt-2 grid grid-cols-1 gap-6 sm:grid-cols-2"
          >
            {(["medication", "prescription"] as const).map((value) => {
              const isPrescription = value === "prescription";
              const isDisabled = isPrescription && !prescriptionEnabled;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={false}
                  aria-disabled={isDisabled}
                  disabled={isDisabled}
                  tabIndex={isDisabled ? -1 : 0}
                  onClick={() => {
                    if (isDisabled) return;
                    setRequestType(value);
                    setStep("form");
                  }}
                  className={cn(
                    "group relative rounded-card border border-border bg-card text-left shadow-sm transition-all duration-normal ease-standard",
                    isDisabled
                      ? "opacity-60 cursor-not-allowed"
                      : "hover:shadow-lg hover:border-primary/50",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                  )}
                >
                  {isDisabled && (
                    <span className="absolute right-3 top-3 inline-flex items-center rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                      Unavailable for further notice
                    </span>
                  )}
                  <div className="flex flex-col gap-4 p-8">
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
                      {value === "prescription" ? (
                        <FileText className="h-8 w-8" aria-hidden />
                      ) : (
                        <Pill className="h-8 w-8" aria-hidden />
                      )}
                    </span>
                    <div className="flex flex-col gap-1.5">
                      <h3 className="text-xl font-semibold">
                        {value === "prescription"
                          ? t("patient.newRequest.cardPrescriptionTitle")
                          : t("patient.newRequest.cardMedicationTitle")}
                      </h3>
                      <p className="text-base text-muted-foreground">
                        {value === "prescription"
                          ? t("patient.newRequest.cardPrescriptionBody")
                          : t("patient.newRequest.cardMedicationBody")}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <>
          {/* Ghost button to go back to the card picker */}
          <button
            type="button"
            onClick={() => setStep("choose")}
            className="inline-flex items-center gap-1 text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {t("patient.newRequest.changeType")}
          </button>

      {requestType === "prescription" ? (
        <>
          <ImageDropzone
            file={pickedOriginal ?? imageFile ?? null}
            onFileChange={onFileChange}
            label={t("patient.newRequest.imageLabel")}
            hint={t("patient.newRequest.imageHint")}
            error={tr(errors.image?.message)}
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
                    onConfirm={() => redaction.confirm()}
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
          <p className="text-xs text-danger">{tr(errors.prescription_mode.message)}</p>
        ) : null}
      </fieldset>

      {prescriptionMode === "specific" ? (
        <div className="animate-fade-in">
          <Field
            label={t("patient.newRequest.descriptionLabelSpecific")}
            hint={t("patient.newRequest.descriptionHint")}
            error={tr(errors.description?.message)}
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
        error={tr(errors.wilaya_codes?.message)}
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
          <p className="text-xs text-danger">{tr(errors.with_chifa.message)}</p>
        ) : null}
      </fieldset>
        </>
      ) : (
        <MedicationFields
          imageFile={imageFile}
          onFileChange={(file) => {
            // Medication tab never runs OCR or redaction — the file goes
            // straight into the form. The server runs AI validation on
            // submit (see backend/app/services/medication_validation.py).
            setValue("image", file, { shouldValidate: true });
            setServerError(null);
          }}
          descriptionValue={descriptionValue}
          onDescriptionChange={(v) =>
            setValue("description", v, { shouldValidate: false })
          }
          descriptionError={tr(errors.description?.message)}
          wilayaCodes={wilayaCodes}
          onWilayaChange={(codes) => {
            userTouchedWilaya.current = true;
            setValue("wilaya_codes", codes, { shouldValidate: true });
          }}
          wilayaError={tr(errors.wilaya_codes?.message)}
        />
      )}

      {(uploading || processing) && !serverError ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          {uploading ? (
            <>
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{t("patient.newRequest.uploading", { percent: progress })}</span>
                <Button type="button" variant="ghost" size="sm" onClick={onCancelUpload}>
                  {t("patient.newRequest.cancel")}
                </Button>
              </div>
              <ProgressBar value={progress} label={t("patient.newRequest.submitting")} />
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-sm text-teal-600 dark:text-teal-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                <span>{t(PROCESSING_MESSAGES[processingMsgIdx])}</span>
              </div>
              <div className="flex gap-1" aria-hidden>
                <span className="h-1.5 w-1.5 rounded-full bg-teal-600/50 dark:bg-teal-400/50 animate-bounce" style={{ animationDelay: "0ms" }} />
                <span className="h-1.5 w-1.5 rounded-full bg-teal-600/50 dark:bg-teal-400/50 animate-bounce" style={{ animationDelay: "150ms" }} />
                <span className="h-1.5 w-1.5 rounded-full bg-teal-600/50 dark:bg-teal-400/50 animate-bounce" style={{ animationDelay: "300ms" }} />
              </div>
              <p className="text-xs text-teal-500 dark:text-teal-400">{t("patient.newRequest.processing.hint")}</p>
            </>
          )}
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
            // Prescription tab: also wait for OCR/redaction to finish and
            // require a description when in "specific" mode, and require a
            // Chifa choice.
            (requestType === "prescription" &&
              (redactionBusy ||
                (prescriptionMode === "specific" && !descriptionValue.trim()) ||
                !withChifa)) ||
            // Both tabs need an image + at least one wilaya.
            !imageFile ||
            wilayaCodes.length === 0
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
        </>
      )}
    </form>
  );
}

/* ------------------------------------------------------------ Medication */

/**
 * Simpler shape for the Medication tab of the create-request form.
 *
 * The patient picks a photo of an actual medication product (box, bottle,
 * package, blister pack) plus the same wilaya + chifa fields the Prescription
 * tab uses. There is NO:
 *   - OCR
 *   - redaction editor
 *   - manual review (admin never sees these)
 *   - prescription-mode picker (the photo IS the medication — no need to
 *     type a name)
 *
 * The server runs the configured AI provider on submit and rejects
 * non-medication images with a 422 (see backend/app/services/medication_validation.py).
 *
 * Owns no state of its own — props are controlled by the parent so the
 * parent can render either this sub-form OR the prescription form under
 * the same useForm() context.
 */
interface MedicationFieldsProps {
  imageFile: File | null;
  onFileChange: (file: File | null) => void;
  descriptionValue: string;
  onDescriptionChange: (v: string) => void;
  descriptionError?: string;
  wilayaCodes: string[];
  onWilayaChange: (codes: string[]) => void;
  wilayaError?: string;
}

function MedicationFields({
  imageFile,
  onFileChange,
  descriptionValue,
  onDescriptionChange,
  descriptionError,
  wilayaCodes,
  onWilayaChange,
  wilayaError,
}: MedicationFieldsProps) {
  const { t } = useI18n();

  const onDropzoneFileChange = (file: File | null) => {
    if (!file) {
      onFileChange(null);
      return;
    }
    // Run the same client-side pre-validation the Prescription tab uses
    // so the patient sees instant feedback on type/size.
    const result = validateImageFile(file);
    onFileChange(result.ok ? file : file); // surface the field error
  };

  return (
    <>
      <ImageDropzone
        file={imageFile}
        onFileChange={onDropzoneFileChange}
        label={t("patient.newRequest.medicationImageLabel")}
        hint={t("patient.newRequest.medicationImageHint")}
        error={descriptionError /* no image error in this branch */}
        previewAlt={t("patient.newRequest.previewAlt")}
      />

      <Field
        label={t("patient.newRequest.medicationDescriptionLabel")}
        hint={t("patient.newRequest.medicationDescriptionHint")}
        error={descriptionError}
      >
        {({ id, describedBy, invalid }) => (
          <Textarea
            id={id}
            placeholder={t("patient.newRequest.medicationDescriptionPlaceholder")}
            aria-describedby={describedBy}
            invalid={invalid}
            maxLength={1000}
            value={descriptionValue}
            onChange={(e) => onDescriptionChange(e.target.value)}
          />
        )}
      </Field>

      <WilayaMultiSelect
        value={wilayaCodes}
        onChange={onWilayaChange}
        label={t("patient.newRequest.wilayaLabel")}
        hint={t("patient.newRequest.wilayaHint")}
        placeholder={t("auth.registerPharmacist.wilayaPlaceholder")}
        required
        error={wilayaError}
      />
      {/* No Carte Chifa picker in the Medication flow. The backend stores
          `with_chifa=False` by default for these rows; pharmacy-side
          rendering skips the Chifa badge on medication-type requests. */}
    </>
  );
}
