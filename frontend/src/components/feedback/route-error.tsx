import { isRouteErrorResponse, useRouteError, useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { useI18n } from "@/i18n";

/**
 * Route-level error fallback (F1.10) wired as the router's `errorElement`.
 * Handles React Router thrown responses (404/403/etc.) as well as generic
 * render errors surfaced by the nearest ErrorBoundary.
 */
export function RouteError() {
  const { t } = useI18n();
  const error = useRouteError();
  const navigate = useNavigate();

  let status = 0;
  let title = t("errors.genericTitle");
  let message = t("errors.generic");

  if (isRouteErrorResponse(error)) {
    status = error.status;
    if (error.status === 404) {
      title = t("errors.notFoundTitle");
      message = t("errors.notFoundBody");
    } else if (error.status === 403) {
      title = t("errors.forbiddenTitle");
      message = t("errors.forbiddenBody");
    } else if (error.status === 503) {
      title = t("errors.maintenanceTitle");
      message = t("errors.maintenanceBody");
    } else {
      // ErrorResponse.data holds the thrown body (often { detail }); `.error`
      // may carry a nested Error on re-thrown boundaries -- cast loosely.
      const data = error.data as { detail?: string } | undefined;
      const nested = (error as unknown as { error?: { message?: string } }).error;
      message = nested?.message ?? data?.detail ?? message;
    }
  } else if (error instanceof Error) {
    message = error.message;
  }

  return (
    <Container size="md" className="flex min-h-[70vh] flex-col items-center justify-center gap-4 py-16 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-danger/10 text-danger">
        <AlertTriangle className="h-8 w-8" aria-hidden />
      </span>
      <div className="flex flex-col gap-1">
        {status > 0 ? (
          <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {status}
          </p>
        ) : null}
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        <p className="mx-auto max-w-md text-sm text-muted-foreground">{message}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" leftIcon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate(-1)}>
          {t("common.goBack")}
        </Button>
        <Button onClick={() => navigate("/")}>{t("common.goHome")}</Button>
      </div>
    </Container>
  );
}
