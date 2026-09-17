import { useState, type ReactNode } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Phone } from "lucide-react";

import { Brand } from "@/components/layout/brand";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useI18n } from "@/i18n";

const RECLAMATION_PHONES = ["0549427466", "0674558798"];

/**
 * PublicLayout — for unauthenticated marketing/auth pages. Minimal chrome: a
 * top bar with the brand and Login/Sign-up CTAs, and a centered content area.
 */
export function PublicLayout({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [reclamationOpen, setReclamationOpen] = useState(false);
  const logoClass = pathname === "/"
    ? "shrink-0 [&_img]:h-12 sm:[&_img]:h-20"
    : pathname === "/login"
      ? "[&_img]:h-40"
      : pathname === "/register" || pathname === "/register-pharmacist"
        ? "[&_img]:h-24"
        : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <a href="#main-content" className="skip-link">
        {t("common.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-card/80 backdrop-blur">
        <Container size="full" className="flex h-16 items-center justify-between">
          <Brand className={logoClass} />
          <nav className="flex items-center gap-2 sm:gap-3" aria-label={t("common.account")}>
            <LanguageToggle className="h-8 w-auto px-3 sm:h-10" />
            <Button asChild variant="ghost" size="md" className="h-8 px-2.5 text-xs sm:h-10 sm:px-4 sm:text-sm">
              <Link to="/login">{t("landing.signIn")}</Link>
            </Button>
            <Button asChild size="md" className="h-8 px-2.5 text-xs sm:h-10 sm:px-4 sm:text-sm">
              <Link to="/register">{t("landing.ctaPatient")}</Link>
            </Button>
          </nav>
        </Container>
      </header>
      <main id="main-content" className="flex-1" tabIndex={-1}>
        {children ?? <Outlet />}
      </main>
      <footer className="border-t border-border py-6 text-center text-sm text-muted-foreground">
        <Container>
          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-center sm:gap-4">
            <span>&copy; {new Date().getFullYear()} Pharmy &middot; {t("common.tagline")}</span>
            <span className="hidden sm:inline" aria-hidden>
              ·
            </span>
            <Link to="/terms" className="font-medium text-primary hover:underline">
              {t("legal.footerLink")}
            </Link>
            <span className="hidden sm:inline" aria-hidden>
              ·
            </span>
            <button
              type="button"
              onClick={() => setReclamationOpen(true)}
              className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("legal.reclamationLink")}
            </button>
          </div>
        </Container>
      </footer>
      <Dialog open={reclamationOpen} onOpenChange={setReclamationOpen}>
        <DialogContent
          title={t("legal.reclamationTitle")}
          description={t("legal.reclamationBody")}
        >
          <div className="flex flex-col gap-2">
            {RECLAMATION_PHONES.map((phone) => (
              <a
                key={phone}
                href={`tel:${phone}`}
                dir="ltr"
                className="inline-flex items-center gap-2 rounded-input border border-border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Phone className="h-4 w-4 text-primary" aria-hidden />
                {phone}
              </a>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
