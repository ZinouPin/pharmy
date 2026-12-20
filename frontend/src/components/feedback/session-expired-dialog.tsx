import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Lock, Phone, ShieldAlert } from "lucide-react";

import { sessionExpiry } from "@/auth/sessionExpiry";
import { tokenStore } from "@/auth/tokenStore";
import { useAuth, LoginError } from "@/auth";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { ROLE_HOME } from "@/lib/domain";

const schema = z.object({
  phone: z.string().min(1, "auth.validation.phoneRequired").regex(/^0\d{9}$/, "auth.validation.phoneInvalid"),
  password: z.string().min(1, "auth.validation.passwordRequired"),
});
type FormValues = z.infer<typeof schema>;

/**
 * SessionExpiredDialog (F2.4). Opens when the axios interceptor detects a 401
 * on a non-auth request. It does NOT redirect: the user re-authenticates in a
 * modal that preserves the route they were on (sessionExpiry.returnTo), so
 * they land back exactly where they were.
 *
 * The dialog is mounted once near the app root (see App.tsx).
 */
export function SessionExpiredDialog() {
  const { login } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [rootError, setRootError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { phone: "", password: "" },
  });

  // Subscribe to the expiry channel.
  useEffect(() => {
    return sessionExpiry.subscribe((state) => {
      setOpen(state.open);
      if (state.open) {
        setRootError(null);
        reset();
      }
    });
  }, [reset]);

  const close = () => {
    sessionExpiry.close();
    setOpen(false);
  };

  const onSubmit = async (values: FormValues) => {
    setRootError(null);
    try {
      // Preserve the original Remember-me choice (session-only logins
      // must not be silently upgraded to persistent on re-login).
      const user = await login(
        values.phone,
        values.password,
        tokenStore.getRememberChoice() ?? true,
      );
      const { returnTo } = sessionExpiry.get();
      close();
      // Return the user to where they were — or their role home as a fallback.
      navigate(returnTo ?? ROLE_HOME[user.role], { replace: true });
    } catch (err) {
      if (err instanceof LoginError) {
        if (err.reason === "invalid-credentials") {
          setRootError(t("auth.login.invalidCredentials"));
        } else if (err.reason === "locked") {
          setRootError(t("auth.lockout.title"));
        } else if (err.reason === "suspended") {
          setRootError(t("errors.suspended"));
        } else {
          setRootError(t("errors.generic"));
        }
      } else {
        setRootError(t("errors.generic"));
      }
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        title={t("auth.sessionExpired.title")}
        description={t("auth.sessionExpired.message")}
      >
        <div className="mb-4 flex items-center gap-3 rounded-md bg-warning/10 p-3 text-warning">
          <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden />
          <span className="text-sm">{t("auth.sessionExpired.message")}</span>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(onSubmit)(e)}
          className="flex flex-col gap-4"
          noValidate
        >
          {rootError ? (
            <div role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
              {rootError}
            </div>
          ) : null}

          <Field label={t("auth.login.phoneLabel")} required error={errors.phone?.message ? t(errors.phone.message) : undefined}>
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

          <Field label={t("auth.login.passwordLabel")} required error={errors.password?.message ? t(errors.password.message) : undefined}>
            {({ id, describedBy, invalid }) => (
              <PasswordInput
                id={id}
                autoComplete="current-password"
                invalid={invalid}
                aria-describedby={describedBy}
                startIcon={<Lock className="h-4 w-4" />}
                showLabel={t("auth.login.showPassword")}
                hideLabel={t("auth.login.hidePassword")}
                {...register("password")}
              />
            )}
          </Field>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={isSubmitting}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {t("auth.sessionExpired.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
