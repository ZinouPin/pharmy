import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  Building2,
  FileText,
  Lock,
  MapPin,
  Phone,
  User2,
  UploadCloud,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { TermsConsent } from "@/components/auth/TermsConsent";
import { Brand } from "@/components/layout/brand";
import { Container } from "@/components/layout/container";
import { Card, CardContent } from "@/components/ui/card";
import { authApi } from "@/api";
import { useAuth } from "@/auth";
import { toHttpError } from "@/api/client";
import { mapUploadError } from "@/lib/uploadErrors";
import { writeTermsAccepted } from "@/lib/termsConsent";
import { useI18n } from "@/i18n";
import { WilayaMultiSelect } from "@/components/ui/wilaya-multi-select";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const pharmacistSchema = z
  .object({
    name: z.string().min(1, "auth.validation.nameRequired").max(100, "auth.validation.nameTooLong"),
    phone: z.string().min(1, "auth.validation.phoneRequired").regex(/^0\d{9}$/, "auth.validation.phoneInvalid"),
    password: z
      .string()
      .min(8, "auth.validation.passwordMin")
      .max(255)
      .regex(/[A-Z]/, "auth.validation.passwordUppercase")
      .regex(/[a-z]/, "auth.validation.passwordLowercase")
      .regex(/\d/, "auth.validation.passwordDigit"),
    confirm: z.string().min(1, "auth.validation.confirmRequired"),
    pharmacy_name: z.string().min(1, "auth.validation.fieldRequired").max(200),
    pharmacy_address: z.string().min(1, "auth.validation.fieldRequired").max(300),
    wilaya_codes: z
      .array(z.string())
      .min(1, "auth.registerPharmacist.wilayaRequired")
      .max(30, "auth.registerPharmacist.wilayaRequired"),
    proof_document: z
      .custom<File | undefined>((v) => v instanceof File, "auth.validation.fileRequired")
      .refine((f) => f && f.size > 0, "auth.validation.fileRequired")
      .refine((f) => !f || f.size <= MAX_FILE_BYTES, "auth.registerPharmacist.fileTooLarge"),
    terms: z.string().refine((v) => v === "agree", "auth.validation.termsRequired"),
  })
  .refine((d) => d.password === d.confirm, {
    message: "auth.validation.passwordMismatch",
    path: ["confirm"],
  });
type FormValues = z.infer<typeof pharmacistSchema>;

const ACCEPTED = ["image/png", "image/jpeg", "image/jpg", "application/pdf"];

/**
 * Pharmacist registration (F2.3) — multipart upload of a proof document.
 *
 * NOTE on license number: F2.3 lists it, but the backend contract
 * (POST /auth/register/pharmacist) only persists name, phone, password,
 * pharmacy_name, pharmacy_address, proof_document. The licence IS the uploaded
 * document (the admin detail endpoint even derives `license_number` from the
 * proof path). Per "do not invent API params", those fields are omitted and
 * flagged in the F2 report as a backend-contract gap.
 *
 * Validation: required fields, password length, file type + size, and
 * duplicate-email handling. On success the user is auto-logged in (status
 * pending) and routed to the pending gate.
 */
export function RegisterPharmacistPage() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { t } = useI18n();
  const [fileName, setFileName] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    trigger,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(pharmacistSchema),
    defaultValues: {
      name: "",
      phone: "",
      password: "",
      confirm: "",
      pharmacy_name: "",
      pharmacy_address: "",
      wilaya_codes: [],
      terms: "",
    },
  });

  const proof = watch("proof_document");

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      setError("proof_document", { message: t("auth.registerPharmacist.invalidFileType") });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError("proof_document", { message: t("auth.registerPharmacist.fileTooLarge") });
      return;
    }
    setValue("proof_document", file, { shouldValidate: true });
    setFileName(file.name);
  };

  const onSubmit = async (values: FormValues) => {
    if (!values.proof_document) {
      setError("proof_document", { message: t("auth.validation.fileRequired") });
      return;
    }
    try {
      await authApi.registerPharmacist({
        name: values.name,
        phone: values.phone,
        password: values.password,
        pharmacy_name: values.pharmacy_name,
        pharmacy_address: values.pharmacy_address,
        wilaya_codes: values.wilaya_codes,
        proof_document: values.proof_document,
      });
      // Consent collected by the "I agree" radio below; persist it so no
      // other surface re-prompts (localStorage only, same key as before).
      writeTermsAccepted();
      // Auto-login -> status pending -> lands on the pending gate.
      try {
        await login(values.phone, values.password);
      } catch {
        // If login can't complete, send them to the manual login; the pending
        // gate will still apply once they sign in.
        toast.success(t("auth.registerPharmacist.success"));
        navigate("/login", { replace: true });
        return;
      }
      toast.success(t("auth.registerPharmacist.success"));
      navigate("/pharmacist/pending", { replace: true });
    } catch (err) {
      const httpError = toHttpError(err);
      if (/exists|registered|already/i.test(httpError.message)) {
        setError("phone", { message: t("auth.register.phoneExists") });
      } else if (httpError.status === 429) {
        // Rate-limited upload — surface a friendly, context-specific message
        // rather than the raw backend detail.
        const friendly = mapUploadError(err, "pharmacist-registration");
        toast.error(friendly?.title ?? t("errors.generic"), {
          description: friendly?.body,
        });
      } else {
        toast.error(httpError.message || t("errors.generic"));
      }
    }
  };

  // Keep filename in sync if the file was set programmatically.
  if (proof && proof.name !== fileName) setFileName(proof.name);

  const tr = (key: string | undefined): string | undefined => (key ? t(key) : undefined);

  return (
    <div className="relative flex h-screen flex-col items-center justify-center overflow-hidden px-4 py-4">
      <div className="absolute inset-0 bg-cover bg-center bg-no-repeat" style={{ backgroundImage: 'url("/loginpharm.webp")' }} />
      <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-background/40 to-background/0" />
      <Container size="md" className="relative z-10 w-full overflow-y-auto no-scrollbar">
        <div className="mb-4 flex justify-center">
          <Brand className="[&_img]:h-24" />
        </div>
          <div className="mb-4 flex flex-col gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{t("auth.registerPharmacist.title")}</h1>
            <p className="text-sm text-muted-foreground">{t("auth.registerPharmacist.subtitle")}</p>
          </div>

          <form
            onSubmit={(e) => void handleSubmit(onSubmit)(e)}
            className="flex flex-col gap-4"
            noValidate
          >
            {/* Account */}
            <Card>
              <CardContent className="flex flex-col gap-4 p-6">
                <h2 className="text-base font-semibold">{t("auth.registerPharmacist.accountSection")}</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("auth.registerPharmacist.nameLabel")} required error={tr(errors.name?.message)}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        autoComplete="name"
                        invalid={invalid}
                        aria-describedby={describedBy}
                        startIcon={<User2 className="h-4 w-4" />}
                        {...register("name")}
                      />
                    )}
                  </Field>
                  <Field label={t("auth.registerPharmacist.phoneLabel")} required error={tr(errors.phone?.message)}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        type="tel"
                        autoComplete="tel"
                        invalid={invalid}
                        aria-describedby={describedBy}
                        startIcon={<Phone className="h-4 w-4" />}
                        {...register("phone")}
                      />
                    )}
                  </Field>
                </div>
                <Field
                  label={t("auth.registerPharmacist.passwordLabel")}
                  required
                  hint={t("auth.registerPharmacist.passwordHint")}
                  error={tr(errors.password?.message)}
                >
                  {({ id, describedBy, invalid }) => (
                    <PasswordInput
                      id={id}
                      autoComplete="new-password"
                      placeholder={t("auth.login.passwordPlaceholder")}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      startIcon={<Lock className="h-4 w-4" />}
                      showLabel={t("auth.login.showPassword")}
                      hideLabel={t("auth.login.hidePassword")}
                      {...register("password")}
                    />
                  )}
                </Field>
                <Field
                  label={t("auth.registerPharmacist.confirmLabel")}
                  required
                  error={tr(errors.confirm?.message)}
                >
                  {({ id, describedBy, invalid }) => (
                    <PasswordInput
                      id={id}
                      autoComplete="new-password"
                      placeholder={t("auth.login.passwordPlaceholder")}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      startIcon={<Lock className="h-4 w-4" />}
                      showLabel={t("auth.login.showPassword")}
                      hideLabel={t("auth.login.hidePassword")}
                      {...register("confirm")}
                    />
                  )}
                </Field>
              </CardContent>
            </Card>

            {/* Pharmacy */}
            <Card>
              <CardContent className="flex flex-col gap-4 p-6">
                <h2 className="text-base font-semibold">{t("auth.registerPharmacist.pharmacySection")}</h2>
                <Field
                  label={t("auth.registerPharmacist.pharmacyNameLabel")}
                  required
                  error={tr(errors.pharmacy_name?.message)}
                >
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      startIcon={<Building2 className="h-4 w-4" />}
                      {...register("pharmacy_name")}
                    />
                  )}
                </Field>
                <Field
                  label={t("auth.registerPharmacist.addressLabel")}
                  required
                  error={tr(errors.pharmacy_address?.message)}
                >
                  {({ id, describedBy, invalid }) => (
                    <Textarea
                      id={id}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      rows={2}
                      className="!pt-2"
                      placeholder={t("auth.registerPharmacist.addressPlaceholder")}
                      {...register("pharmacy_address")}
                    />
                  )}
                </Field>
                <WilayaMultiSelect
                  value={watch("wilaya_codes") ?? []}
                  onChange={(codes) => setValue("wilaya_codes", codes, { shouldValidate: true })}
                  label={t("auth.registerPharmacist.wilayaLabel")}
                  hint={t("auth.registerPharmacist.wilayaHint")}
                  placeholder={t("auth.registerPharmacist.wilayaPlaceholder")}
                  required
                  error={tr(errors.wilaya_codes?.message)}
                />
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5" aria-hidden /> {t("auth.registerPharmacist.wilayaMatchHint")}
                </div>

                <Field
                  label={t("auth.registerPharmacist.proofLabel")}
                  required
                  hint={t("auth.registerPharmacist.proofHint")}
                  error={tr(errors.proof_document?.message)}
                >
                  {({ id, describedBy, invalid }) => (
                    <div>
                      <Label htmlFor={id} className="sr-only">
                        {t("auth.registerPharmacist.proofLabel")}
                      </Label>
                      <input
                        id={id}
                        type="file"
                        accept={ACCEPTED.join(",")}
                        aria-describedby={describedBy}
                        aria-invalid={invalid || undefined}
                        onChange={(e) => {
                          void onFileChange(e);
                          void trigger("proof_document");
                        }}
                        className="sr-only"
                      />
                      <label
                        htmlFor={id}
                        className={[
                          "flex cursor-pointer items-center gap-3 rounded-md border border-dashed px-4 py-3 text-sm transition-colors",
                          invalid
                            ? "border-danger text-danger"
                            : "border-input text-muted-foreground hover:bg-muted",
                        ].join(" ")}
                      >
                        <UploadCloud className="h-5 w-5" aria-hidden />
                        <span className="flex-1">
                          {fileName ? (
                            <span className="flex items-center gap-1.5 font-medium text-foreground">
                              <FileText className="h-4 w-4" aria-hidden /> {fileName}
                            </span>
                          ) : (
                            t("auth.registerPharmacist.proofCta")
                          )}
                        </span>
                      </label>
                    </div>
                  )}
                </Field>
              </CardContent>
            </Card>

            <TermsConsent
              error={tr(errors.terms?.message)}
              inputProps={register("terms")}
            />

            <Button
              type="submit"
              block
              size="lg"
              loading={isSubmitting}
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              {t("auth.registerPharmacist.submit")}
            </Button>
          </form>

          <div className="mt-4 flex flex-col gap-2 text-center text-sm text-muted-foreground">
            <p>
              {t("auth.registerPharmacist.areYouPatient")}{" "}
              <Link to="/register" className="font-medium text-primary hover:underline">
                {t("auth.register.registerPharmacist")}
              </Link>
            </p>
            <p>
              {t("auth.registerPharmacist.alreadyApproved")}{" "}
              <Link to="/login" className="font-medium text-primary hover:underline">
                {t("auth.login.title")}
              </Link>
            </p>
          </div>
        </Container>
    </div>
  );
}
