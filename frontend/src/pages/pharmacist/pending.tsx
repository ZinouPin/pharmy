import { Link } from "react-router-dom";
import { Clock, HelpCircle, LogOut } from "lucide-react";

import { useAuth } from "@/auth";
import { useLogout } from "@/hooks/useLogout";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { Brand } from "@/components/layout/brand";
import { UserStatusPill } from "@/components/ui/status-pill";

/**
 * Pharmacist gate screen for pending / rejected / suspended statuses.
 *
 * Reached when an authenticated pharmacist cannot yet access the feed. The
 * exact copy adapts to the status. Sign-out is available; sign-out-everywhere
 * is offered for suspended accounts.
 */
export function PharmacistPendingPage() {
  const { user, status } = useAuth();
  const signOut = useLogout();

  const variant =
    status === "rejected"
      ? "rejected"
      : status === "suspended"
        ? "suspended"
        : "pending";

  const copy = {
    pending: {
      icon: Clock,
      title: "Application under review",
      body: "Our admin team reviews every pharmacy application, usually within one business day. You’ll be notified the moment you’re approved — then you can start responding to requests.",
    },
    rejected: {
      icon: HelpCircle,
      title: "Application not approved",
      body: "We weren’t able to approve this application. If you believe this is an error, please contact support. You’ll need to register again with a different phone.",
    },
    suspended: {
      icon: HelpCircle,
      title: "Account suspended",
      body: "Your account has been suspended by an administrator. Please contact support if you’d like to discuss reinstatement.",
    },
  }[variant];

  const Icon = copy.icon;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="px-4 py-5">
        <Container size="lg">
          <Brand />
        </Container>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <Container size="md">
          <Card>
            <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-50 text-primary">
                <Icon className="h-8 w-8" aria-hidden />
              </span>
              <div className="flex flex-col items-center gap-2">
                {status ? <UserStatusPill status={status} /> : null}
                <h1 className="text-2xl font-bold tracking-tight">{copy.title}</h1>
                <p className="mx-auto max-w-md text-sm text-muted-foreground">{copy.body}</p>
              </div>

              {user?.phone ? (
                <p className="text-xs text-muted-foreground">
                  Signed in as <span className="font-medium text-foreground">{user.phone}</span>
                </p>
              ) : null}

              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                {variant === "rejected" ? (
                  <Button asChild>
                    <Link to="/register-pharmacist">Register again</Link>
                  </Button>
                ) : null}
                <Button variant="outline" onClick={() => void signOut()} leftIcon={<LogOut className="h-4 w-4" />}>
                  Sign out
                </Button>
              </div>
            </CardContent>
          </Card>
        </Container>
      </main>
    </div>
  );
}
