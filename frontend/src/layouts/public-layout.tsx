import { type ReactNode } from "react";
import { Link, Outlet } from "react-router-dom";

import { Brand } from "@/components/layout/brand";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";

/**
 * PublicLayout — for unauthenticated marketing/auth pages. Minimal chrome: a
 * top bar with the brand and Login/Sign-up CTAs, and a centered content area.
 */
export function PublicLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-card/80 backdrop-blur">
        <Container className="flex h-16 items-center justify-between">
          <Brand />
          <nav className="flex items-center gap-2" aria-label="Account">
            <Button asChild variant="ghost" size="sm">
              <Link to="/login">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link to="/register">Get started</Link>
            </Button>
          </nav>
        </Container>
      </header>
      <main id="main-content" className="flex-1" tabIndex={-1}>
        {children ?? <Outlet />}
      </main>
      <footer className="border-t border-border py-6 text-center text-sm text-muted-foreground">
        <Container>
          © {new Date().getFullYear()} Pharmy · Connecting patients &amp; pharmacies
        </Container>
      </footer>
    </div>
  );
}
