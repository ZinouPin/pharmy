import { useId } from "react";
import { Link } from "react-router-dom";
import type { UseFormRegisterReturn } from "react-hook-form";
import { AlertCircle } from "lucide-react";

import { Radio } from "@/components/ui/radio";
import { useI18n } from "@/i18n";

export interface TermsConsentProps {
  /** Translated validation error, if any. */
  error?: string;
  /** Spreads react-hook-form's registration (name/onChange/onBlur/ref). */
  inputProps: UseFormRegisterReturn;
}

/**
 * "I agree to the Privacy & Policy" radio used on both registration
 * forms. Replaces the removed global TermsGate: consent is collected
 * per-registration and persisted to localStorage by the form itself.
 */
export function TermsConsent({ error, inputProps }: TermsConsentProps) {
  const { t } = useI18n();
  const radioId = useId();
  const errorId = `${radioId}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={radioId}
        className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground"
      >
        <Radio
          id={radioId}
          value="agree"
          invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          {...inputProps}
          className="mt-0.5 shrink-0"
        />
        <span>
          {t("auth.register.termsConsentPrefix")}{" "}
          <Link to="/terms" className="font-medium text-primary hover:underline">
            {t("auth.register.termsConsentLink")}
          </Link>
        </span>
      </label>
      {error ? (
        <p id={errorId} role="alert" className="flex items-center gap-1 text-xs font-medium text-danger">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}
