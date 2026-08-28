import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { useTermsAcceptance } from "@/hooks/useTermsAcceptance";
import { useI18n } from "@/i18n";

const LazyTermsPage = lazy(() =>
  import("@/pages/legal/TermsPage").then((m) => ({ default: m.TermsPage })),
);

export function TermsGate() {
  const { t, dir } = useI18n();
  const { accepted, accept } = useTermsAcceptance();
  const [checked, setChecked] = useState(false);
  const [reachedBottom, setReachedBottom] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);


  // Lock background scroll while gate is active
  useEffect(() => {
    if (!accepted) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
    return undefined;
  }, [accepted]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Consider reached bottom when within 24px of the end
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    if (atBottom) setReachedBottom(true);
  }, []);

  // Also check on mount / when dialog opens (content may already fit without scroll)
  // and re-check when lazy content loads and changes height.
  useEffect(() => {
    if (!dialogOpen) return;
    const id = requestAnimationFrame(() => handleScroll());
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return () => cancelAnimationFrame(id);
    const ro = new ResizeObserver(() => handleScroll());
    ro.observe(el);
    return () => {
      cancelAnimationFrame(id);
      ro.disconnect();
    };
  }, [dialogOpen, handleScroll]);

  if (accepted) return null;

  const canAccept = checked && reachedBottom;
  const step = !reachedBottom ? 1 : !checked ? 2 : 3;

  return (
    <div
      data-testid="terms-gate"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-background p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("legal.gate.title")}
    >
      <div
        dir={dir}
        className="flex max-h-[92dvh] w-full max-w-[560px] flex-col gap-5 sm:gap-7 overflow-y-auto overscroll-contain rounded-[20px] border-2 border-muted-foreground/20 bg-card p-5 shadow-2xl sm:p-8 ring-1 ring-black/[0.04]"
      >
        <div className="space-y-2 sm:space-y-3 text-center px-1">
          <h1 className="text-[18px] sm:text-[22px] font-bold tracking-tight">{t("legal.gate.title")}</h1>
          <p className="mx-auto max-w-[36ch] text-[13px] sm:text-[13.5px] leading-6 text-muted-foreground">{t("legal.gate.description")}</p>
        </div>

        {/* Step guide — enforced order: 1 View → 2 Agree → 3 Accept */}
        <div dir={dir} className="mx-auto flex w-full max-w-[360px] sm:max-w-[420px] items-start justify-between gap-0 py-1 sm:py-2" aria-label="Progress">
          {[
            { n: 1, label: t("legal.gate.viewFull"), done: reachedBottom, active: step === 1 },
            { n: 2, label: "Agree", done: checked, active: step === 2 },
            { n: 3, label: t("legal.gate.accept"), done: false, active: step === 3 },
          ].flatMap((s, idx) => {
            const stepEl = (
              <div key={`step-${s.n}`} className="flex flex-col items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                <div
                  className={cn(
                    "flex h-10 w-10 sm:h-[52px] sm:w-[52px] shrink-0 items-center justify-center rounded-full text-[15px] sm:text-[17px] font-bold leading-none transition-colors",
                    s.done
                      ? "bg-success text-success-foreground shadow-sm"
                      : s.active
                        ? "bg-primary text-primary-foreground shadow-md ring-4 ring-primary/15"
                        : "bg-muted text-muted-foreground border border-border",
                  )}
                  aria-current={s.active ? "step" : undefined}
                >
                  <span className="flex h-full w-full items-center justify-center">{s.done ? "✓" : s.n}</span>
                </div>
                <span
                  className={cn(
                    "text-[11px] sm:text-xs leading-tight text-center font-medium px-0.5 sm:px-1 max-w-[90px] sm:max-w-[110px] min-h-[28px] flex items-center justify-center break-words",
                    s.active ? "text-foreground" : s.done ? "text-success" : "text-muted-foreground",
                  )}
                >
                  {s.n === 1 ? t("legal.gate.viewFull") : s.n === 2 ? "Agree" : t("legal.gate.accept")}
                </span>
              </div>
            );
            if (idx < 2) {
              const done = idx === 0 ? reachedBottom : checked;
              const connector = (
                <div
                  key={`line-${idx}`}
                  className={cn(
                    "h-0.5 flex-1 rounded-full transition-colors min-w-[8px] sm:min-w-[12px] mt-[20px] sm:mt-[26px]",
                    done ? "bg-success" : "bg-border",
                  )}
                  aria-hidden
                />
              );
              return [stepEl, connector];
            }
            return [stepEl];
          })}
        </div>

        <div lang="ar" dir="rtl" className="rounded-xl border border-border bg-muted/40 p-4 sm:p-5 text-[13px] sm:text-[13.5px] leading-7">
          <p>
            منصة Pharmy وسيط تقني يربط المرضى بالصيدليات لتسهيل العثور على الأدوية. باستخدامك للتطبيق فإنك
            توافق على النظام الأساسي (10 أبواب / 107 مادة) وسياسة الخصوصية وفق القانون 07-18.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            block
            size="lg"
            onClick={() => setDialogOpen(true)}
            className={cn(
              "h-[52px] sm:h-12 text-[15px] sm:text-[14px] font-bold shadow-sm",
              reachedBottom
                ? "border-success text-success hover:bg-success/10"
                : step === 1
                  ? "border-primary text-primary border-2"
                  : "",
            )}
          >
            {reachedBottom ? `✓ ${t("legal.gate.viewFull")}` : t("legal.gate.viewFull")}
          </Button>
          <p
            className={cn(
              "text-center text-xs leading-5 px-1",
              reachedBottom ? "text-success" : step === 1 ? "text-primary font-medium" : "text-muted-foreground",
            )}
          >
            {reachedBottom ? `✓ ${t("legal.gate.scrollHint")}` : t("legal.gate.scrollHint")}
          </p>
        </div>

        <label
          dir={dir}
          className={cn(
            "flex items-start gap-3 sm:gap-4 rounded-xl border-2 p-3.5 sm:p-4 transition-colors",
            !reachedBottom
              ? "border-border bg-muted/30 opacity-60 cursor-not-allowed"
              : checked
                ? "border-primary bg-primary/5 cursor-pointer shadow-sm"
                : "border-muted-foreground/30 bg-card hover:border-muted-foreground/50 hover:shadow-sm cursor-pointer",
          )}
        >
          <Checkbox
            checked={checked}
            disabled={!reachedBottom}
            onChange={(e) => setChecked(e.currentTarget.checked)}
            className="mt-0.5 shrink-0"
          />
          <span className={cn("text-[13px] sm:text-[14px] leading-6 font-medium", !reachedBottom && "text-muted-foreground")}>
            {t("legal.gate.checkbox")}
          </span>
        </label>
        {!reachedBottom && (
          <p className="text-center text-xs text-muted-foreground -mt-1">Complete step 1 first</p>
        )}

        <div className="flex flex-col gap-2 sm:gap-2.5 pt-1">
          <Button
            block
            size="lg"
            className="h-[52px] sm:h-12 text-[15px] sm:text-[15px] font-bold shadow-md"
            disabled={!canAccept}
            onClick={() => accept()}
          >
            {t("legal.gate.accept")}
          </Button>
          {!canAccept && (
            <p className="text-center text-xs font-medium leading-5 text-amber-600 dark:text-amber-400">
              {!reachedBottom
                ? `Step 1 required: ${t("legal.gate.scrollHint")}`
                : !checked
                  ? "Step 2 required: please check the box above"
                  : ""}
            </p>
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground">
          <a href="/terms" className="text-primary hover:underline">
            {t("legal.footerLink")}
          </a>
        </p>

        {/* Full text dialog — must be above the gate (gate is z-[60], dialog needs z-[70]) */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm data-[state=open]:animate-fade-in" />
            <DialogPrimitive.Content
              className={cn(
                "fixed left-1/2 top-1/2 z-[70] grid w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 gap-3 sm:gap-4",
                "rounded-dialog border border-border bg-card p-4 sm:p-6 shadow-lg",
                "data-[state=open]:animate-slide-up",
                "max-h-[92dvh] sm:max-h-[90vh] overflow-hidden",
              )}
            >
              <DialogPrimitive.Title className="text-base sm:text-lg font-semibold text-foreground pr-8">
                {t("legal.terms.title")}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                {t("legal.terms.title")}
              </DialogPrimitive.Description>
              <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="max-h-[65vh] sm:max-h-[70vh] overflow-y-auto overscroll-contain px-1 pb-2 -mr-1 pr-1"
                data-testid="terms-scroll"
              >
                <Suspense fallback={<p className="py-8 text-center text-sm text-muted-foreground">{t("common.loading")}</p>}>
                  <LazyTermsPage />
                </Suspense>
                <div className="mt-6 flex justify-center">
                  <Button
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                    disabled={!reachedBottom}
                  >
                    {reachedBottom ? t("common.close") : t("legal.gate.scrollHint")}
                  </Button>
                </div>
              </div>
              <DialogPrimitive.Close
                aria-label={t("common.closeDialog")}
                className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-button text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" />
              </DialogPrimitive.Close>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </Dialog>
      </div>
    </div>
  );
}
