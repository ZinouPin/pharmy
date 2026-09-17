import { Link, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useEffect } from "react";
import { toast } from "sonner";
import { ArrowRight, Lock, Phone, Timer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Card, CardContent } from "@/components/ui/card";
import { Brand } from "@/components/layout/brand";
import { Container } from "@/components/layout/container";
import { useAuth, LoginError } from "@/auth";
import { tokenStore } from "@/auth/tokenStore";
import { ROLE_HOME } from "@/lib/domain";
import { useLockout } from "@/hooks/useLockout";
import { useI18n } from "@/i18n";

const schema = z.object({
  phone: z.string().min(1, "auth.validation.phoneRequired").regex(/^0\d{9}$/, "auth.validation.phoneInvalid"),
  password: z.string().min(1, "auth.validation.passwordRequired"),
  remember: z.boolean(),
});
type FormValues = z.infer<typeof schema>;

interface LocationFromState {
  from?: { pathname: string };
}

/**
 * Login (F2.1 + F2.7). Functional form backed by AuthContext.login(), which
 * throws a typed LoginError whose `.reason` we map to precise, human-friendly
 * UX:
 *   - invalid-credentials → inline error on the form
 *   - locked              → inline lockout banner with live mm:ss countdown
 *                           and a disabled submit until the timer elapses
 *   - suspended           → inline error
 *   - not-approved        → route to the pharmacist pending gate
 *   - maintenance         → route to the maintenance page
 *   - unknown             → toast
 */
export function LoginPage() {
  const { login } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const lockout = useLockout();

  const from = (location.state as LocationFromState | null)?.from?.pathname;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    // Pre-check from the last choice; default ON for first-time visitors.
    defaultValues: { phone: "", password: "", remember: tokenStore.getRememberChoice() ?? true },
  });

  // Translate a validation message key that zod stored on the field error.
  const tr = (key: string | undefined): string | undefined => (key ? t(key) : undefined);

  const onSubmit = async (values: FormValues) => {
    try {
      const user = await login(values.phone, values.password, values.remember);
      navigate(from ?? ROLE_HOME[user.role], { replace: true });
    } catch (err) {
      if (err instanceof LoginError) {
        if (err.reason === "locked") {
          if (err.lockoutSeconds) lockout.start(err.lockoutSeconds);
          setError("root", { message: t("auth.lockout.title") });
          return;
        }
        if (err.reason === "not-approved") {
          navigate("/pharmacist/pending", { replace: true });
          return;
        }
        if (err.reason === "maintenance") {
          navigate("/maintenance", { replace: true });
          return;
        }
        if (err.reason === "suspended") {
          setError("root", { message: t("errors.suspended") });
          return;
        }
        if (err.reason === "invalid-credentials") {
          setError("root", { message: t("auth.login.invalidCredentials") });
          return;
        }
      }
      // unknown / network
      toast.error(t("errors.generic"));
    }
  };

  // Re-render dependency: when the lockout clears, the banner disappears and
  // the submit re-enables (derived from lockout.locked below).
  useEffect(() => {
    void lockout.locked;
  }, [lockout.locked]);

  const submitDisabled = isSubmitting || lockout.locked;

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-10">
      <div className="absolute inset-0 bg-cover bg-center bg-no-repeat" style={{ backgroundImage: 'url("/login.webp")' }} />
      <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-background/40 to-background/0" />
      <Container size="lg" className="relative z-10 w-full">
        <div className="mb-8 flex justify-center">
          <Brand className="[&_img]:h-24" />
        </div>

          <Card>
            <CardContent className="flex flex-col gap-6 p-6 sm:p-8">
              <div className="flex flex-col gap-2">
                <h1 className="text-2xl font-bold tracking-tight">{t("auth.login.title")}</h1>
                <p className="text-sm text-muted-foreground">{t("auth.login.subtitle")}</p>
              </div>

              <form
                onSubmit={(e) => void handleSubmit(onSubmit)(e)}
                className="flex flex-col gap-4"
                noValidate
              >
                {/* Global form errors (invalid creds, lockout title, suspended). */}
                {errors.root && !lockout.locked ? (
                  <div
                    role="alert"
                    className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger"
                  >
                    {errors.root.message}
                  </div>
                ) : null}

                {/* Lockout banner with live countdown (F2.7). */}
                {lockout.locked ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
                  >
                    <Timer className="h-4 w-4 shrink-0" aria-hidden />
                    <span>{t("auth.lockout.message", { time: lockout.label })}</span>
                  </div>
                ) : null}

                <Field label={t("auth.login.phoneLabel")} required error={tr(errors.phone?.message)}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      type="tel"
                      autoComplete="tel"
                      placeholder={t("auth.login.phonePlaceholder")}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      startIcon={<Phone className="h-4 w-4" />}
                      disabled={lockout.locked}
                      {...register("phone")}
                    />
                  )}
                </Field>

                <Field label={t("auth.login.passwordLabel")} required error={tr(errors.password?.message)}>
                  {({ id, describedBy, invalid }) => (
                    <PasswordInput
                      id={id}
                      autoComplete="current-password"
                      placeholder={t("auth.login.passwordPlaceholder")}
                      invalid={invalid}
                      aria-describedby={describedBy}
                      startIcon={<Lock className="h-4 w-4" />}
                      showLabel={t("auth.login.showPassword")}
                      hideLabel={t("auth.login.hidePassword")}
                      disabled={lockout.locked}
                      {...register("password")}
                    />
                  )}
                </Field>

                <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
                  <Checkbox disabled={lockout.locked} {...register("remember")} />
                  <span>{t("auth.login.rememberMe")}</span>
                </label>

                <Button
                  type="submit"
                  block
                  loading={isSubmitting}
                  disabled={submitDisabled}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                >
                  {t("auth.login.submit")}
                </Button>
              </form>

              <p className="text-center text-sm text-muted-foreground">
                {t("auth.login.noAccount")}{" "}
                <Link to="/register" className="font-medium text-primary hover:underline">
                  {t("auth.login.signUp")}
                </Link>
              </p>
            </CardContent>
          </Card>
        </Container>
    </div>
  );
}
