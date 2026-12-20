import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw, Wrench } from "lucide-react";

import { api } from "@/api/client";
import { Brand } from "@/components/layout/brand";
import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

const AUTO_RETRY_SECONDS = 30;

type Status = "checking" | "down" | "back";

/** Polished 503 maintenance state (F2.8). Probes the public health endpoint
 *  and bounces home when the platform recovers; auto-retries every 30s with a
 *  visible countdown. A manual "Retry now" button short-circuits the timer. */
export function MaintenancePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>("checking");
  const [seconds, setSeconds] = useState(AUTO_RETRY_SECONDS);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const checkHealth = useCallback(async (): Promise<boolean> => {
    try {
      // /health/ready is a public endpoint (see backend main.py) and the most
      // accurate signal that the platform can serve traffic again.
      await api.get("/health/ready", { timeout: 5000 });
      return true;
    } catch {
      // 503 or network error -> still down.
      return false;
    }
  }, []);

  // Manual retry.
  const retryNow = useCallback(async () => {
    setStatus("checking");
    const ok = await checkHealth();
    setStatus(ok ? "back" : "down");
    if (ok) setSeconds(0);
  }, [checkHealth]);

  // Health check + countdown loop.
  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const ok = await checkHealth();
      if (cancelled) return;
      if (ok) {
        setStatus("back");
        // Give the user a beat to read the success state, then go home.
        window.setTimeout(() => {
          if (!cancelled) navigate("/", { replace: true });
        }, 1200);
        return;
      }
      setStatus("down");
      setSeconds(AUTO_RETRY_SECONDS);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s <= 1) {
            if (timerRef.current) clearInterval(timerRef.current);
            void run();
            return AUTO_RETRY_SECONDS;
          }
          return s - 1;
        });
      }, 1000);
    };

    void run();
    return () => {
      cancelled = true;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [checkHealth, navigate]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
      <Container size="sm" className="flex flex-col items-center gap-6 text-center">
        <Brand />

        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-warning/15 text-warning">
          {status === "checking" ? (
            <RefreshCw className="h-8 w-8 animate-spin" aria-hidden />
          ) : (
            <Wrench className="h-8 w-8" aria-hidden />
          )}
        </span>

        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{t("maintenance.title")}</h1>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">{t("maintenance.body")}</p>
        </div>

        <div className="flex flex-col items-center gap-3">
          <Button
            onClick={() => void retryNow()}
            loading={status === "checking"}
            leftIcon={status !== "checking" ? <RefreshCw className="h-4 w-4" /> : undefined}
          >
            {status === "checking" ? t("maintenance.retrying") : t("maintenance.retry")}
          </Button>

          {status === "down" ? (
            <p
              role="status"
              aria-live="polite"
              className="text-xs text-muted-foreground tabular-nums"
            >
              {t("maintenance.retrySeconds", { seconds })}
            </p>
          ) : null}
        </div>
      </Container>
    </div>
  );
}
