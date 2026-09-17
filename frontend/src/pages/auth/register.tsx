import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Lock, Phone, User2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { TermsConsent } from "@/components/auth/TermsConsent";
import { Card, CardContent } from "@/components/ui/card";
import { Brand } from "@/components/layout/brand";
import { Container } from "@/components/layout/container";
import { authApi } from "@/api";
import { toHttpError } from "@/api/client";
import { useAuth } from "@/auth";
import { ROLE_HOME } from "@/lib/domain";
import { writeTermsAccepted } from "@/lib/termsConsent";
import { useI18n } from "@/i18n";

// Mirrors backend UserRegister._validate_password (uppercase + lowercase +
// digit). Kept in sync so a weak password is blocked client-side instead of
// surfacing as a 422 with an unhelpful generic toast.
export const schema = z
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
    terms: z.string().refine((v) => v === "agree", "auth.validation.termsRequired"),
  })
  .refine((d) => d.password === d.confirm, {
    message: "auth.validation.passwordMismatch",
    path: ["confirm"],
  });

type FormValues = z.infer<typeof schema>;

/** Patient registration (F2.2): full validation, duplicate-email handling,
 *  success state, and auto-login after registration. */
export function RegisterPage() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { t } = useI18n();
  const [done, setDone] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", phone: "", password: "", confirm: "", terms: "" },
  });

  const tr = (key: string | undefined): string | undefined => (key ? t(key) : undefined);

  const onSubmit = async (values: FormValues) => {
    try {
      await authApi.register({
        name: values.name,
        phone: values.phone,
        password: values.password,
        role: "patient",
      });
      // Consent collected by the "I agree" radio above; persist it so no
      // other surface re-prompts (localStorage only, same key as before).
      writeTermsAccepted();
      // Auto-login the new patient (the registration endpoint returns status
      // active, so login resolves cleanly to a patient user).
      try {
        const user = await login(values.phone, values.password);
        toast.success(t("auth.register.success"));
        navigate(ROLE_HOME[user.role], { replace: true });
        return;
      } catch {
        // Login failed after a successful registration — show the success
        // screen so the user can sign in manually.
      }
      setDone(true);
    } catch (err) {
      const httpError = toHttpError(err);
      if (httpError.status === 503) {
        // Maintenance mode blocks new sign-ups. Route the user to the
        // dedicated maintenance page (matches the login flow's UX at
        // src/pages/auth/login.tsx:81-83).
        navigate("/maintenance", { replace: true });
        return;
      }
      if (httpError.status === 409 || /exists|registered|already/i.test(String(httpError.message))) {
        setError("phone", { message: t("auth.register.phoneExists") });
        return;
      }
      // FastAPI 422 validation errors arrive as detail: [{loc,msg,type}]. The
      // shared ApiErrorPayload type models `detail` as string (the common
      // case), so we cast through `unknown` here. Route password/phone
      // messages inline so the user sees the real reason instead of a
      // generic toast (the previous behaviour showed an unhelpful generic
      // error because the array stringified into the toast message).
      const detail = httpError.payload?.detail as unknown;
      if (httpError.status === 422 && Array.isArray(detail)) {
        let handled = false;
        for (const e of detail as Array<{ loc?: unknown; msg?: unknown }>) {
          const loc = Array.isArray(e?.loc) ? (e.loc as unknown[]) : [];
          const msg = typeof e?.msg === "string" ? e.msg : "";
          if (loc.includes("password")) {
            setError("password", { message: msg || t("auth.validation.passwordMin") });
            handled = true;
          } else if (loc.includes("phone")) {
            setError("phone", { message: msg || t("auth.validation.phoneInvalid") });
            handled = true;
          }
        }
        if (handled) return;
      }
      toast.error(httpError.message || t("errors.generic"));
    }
  };

  // Success screen (F2.2): shown when registration succeeded but auto-login
  // couldn't complete (e.g. maintenance kicked in mid-flow).
  if (done) {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="px-4 py-5 sm:px-6">
          <Container size="lg">
            <Brand />
          </Container>
        </header>
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-10">
        <Container size="md">
            <Card>
              <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-success/10 text-success">
                  <CheckCircle2 className="h-7 w-7" aria-hidden />
                </span>
                <h1 className="text-xl font-bold">{t("auth.register.success")}</h1>
                <p className="text-sm text-muted-foreground">
                  {t("auth.register.subtitle")}
                </p>
                <Button asChild block>
                  <Link to="/login">{t("auth.login.title")}</Link>
                </Button>
              </CardContent>
            </Card>
          </Container>
        </main>
      </div>
    );
  }

  return (
    <div className="relative flex h-screen flex-col items-center justify-center overflow-hidden px-4 py-4">
      <div className="absolute inset-0 bg-cover bg-center bg-no-repeat" style={{ backgroundImage: 'url("/login.webp")' }} />
      <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-background/40 to-background/0" />
      <Container size="sm" className="relative z-10 w-full overflow-y-auto">
        <div className="mb-4 flex justify-center">
          <Brand className="[&_img]:h-24" />
        </div>
          <Card>
            <CardContent className="flex flex-col gap-4 p-6">
              <div className="flex flex-col gap-2">
                <h1 className="text-2xl font-bold tracking-tight">{t("auth.register.title")}</h1>
                <p className="text-sm text-muted-foreground">{t("auth.register.subtitle")}</p>
              </div>

          <form
            onSubmit={(e) => void handleSubmit(onSubmit)(e)}
            className="flex flex-col gap-4"
            noValidate
          >
            <Field label={t("auth.register.nameLabel")} required error={tr(errors.name?.message)}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  autoComplete="name"
                  placeholder={t("auth.register.namePlaceholder")}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  startIcon={<User2 className="h-4 w-4" />}
                  {...register("name")}
                />
              )}
            </Field>

            <Field label={t("auth.register.phoneLabel")} required error={tr(errors.phone?.message)}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="tel"
                  autoComplete="tel"
                  placeholder={t("auth.login.phonePlaceholder")}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  startIcon={<Phone className="h-4 w-4" />}
                  {...register("phone")}
                />
              )}
            </Field>

            <Field
              label={t("auth.register.passwordLabel")}
              required
              hint={t("auth.register.passwordHint")}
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

            <Field label={t("auth.register.confirmLabel")} required error={tr(errors.confirm?.message)}>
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

            <TermsConsent
              error={tr(errors.terms?.message)}
              inputProps={register("terms")}
            />

            <Button type="submit" block loading={isSubmitting} rightIcon={<ArrowRight className="h-4 w-4" />}>
              {t("auth.register.submit")}
            </Button>
          </form>

          <div className="flex flex-col gap-2 text-center text-sm text-muted-foreground">
            <p>
              {t("auth.register.haveAccount")}{" "}
              <Link to="/login" className="font-medium text-primary hover:underline">
                {t("auth.login.signUp")}
              </Link>
            </p>
            <p>
              {t("auth.register.areYouPharmacy")}{" "}
              <Link to="/register-pharmacist" className="font-medium text-primary hover:underline">
                {t("auth.register.registerPharmacist")}
              </Link>
            </p>
          </div>
            </CardContent>
          </Card>
        </Container>
    </div>
  );
}
