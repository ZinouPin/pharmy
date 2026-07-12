import { Link, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Eye, EyeOff, Lock, Phone, Timer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Brand } from "@/components/layout/brand";
import { Container } from "@/components/layout/container";
import { useAuth, LoginError } from "@/auth";
import { ROLE_HOME } from "@/lib/domain";
import { useLockout } from "@/hooks/useLockout";
import { useI18n } from "@/i18n";

const schema = z.object({
  phone: z.string().min(1, "auth.validation.phoneRequired").regex(/^0\d{9}$/, "auth.validation.phoneInvalid"),
  password: z.string().min(1, "auth.validation.passwordRequired"),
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
  const [showPassword, setShowPassword] = useState(false);
  const lockout = useLockout();

  const from = (location.state as LocationFromState | null)?.from?.pathname;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { phone: "", password: "" },
  });

  // Translate a validation message key that zod stored on the field error.
  const tr = (key: string | undefined): string | undefined => (key ? t(key) : undefined);

  const onSubmit = async (values: FormValues) => {
    try {
      const user = await login(values.phone, values.password);
      toast.success(t("auth.register.success"));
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
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Form side */}
      <div className="flex flex-col justify-center px-4 py-10 sm:px-6 lg:px-12">
        <Container size="sm" className="w-full">
          <div className="mb-8 lg:hidden">
            <Brand />
          </div>
          <div className="mb-8 flex flex-col gap-2">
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
                  leftAdornment={<Phone className="h-4 w-4" />}
                  disabled={lockout.locked}
                  {...register("phone")}
                />
              )}
            </Field>

            <Field label={t("auth.login.passwordLabel")} required error={tr(errors.password?.message)}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder={t("auth.login.passwordPlaceholder")}
                  invalid={invalid}
                  aria-describedby={describedBy}
                  leftAdornment={<Lock className="h-4 w-4" />}
                  rightAdornment={
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      tabIndex={-1}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  }
                  disabled={lockout.locked}
                  {...register("password")}
                />
              )}
            </Field>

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

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t("auth.login.noAccount")}{" "}
            <Link to="/register" className="font-medium text-primary hover:underline">
              {t("auth.login.signUp")}
            </Link>
          </p>
        </Container>
      </div>

      {/* Brand side */}
      <aside className="hidden items-center justify-center bg-gradient-to-br from-primary to-primary-700 p-12 text-primary-foreground lg:flex">
        <div className="max-w-md">
          <Brand className="[&_span]:text-primary-foreground [&_.text-primary]:text-primary-foreground/80" />
          <blockquote className="mt-8 text-2xl font-medium leading-snug">
            “I posted my prescription and had three pharmacies respond within the hour.”
          </blockquote>
          <p className="mt-3 text-primary-foreground/80">— A Pharmy patient</p>
        </div>
      </aside>
    </div>
  );
}
