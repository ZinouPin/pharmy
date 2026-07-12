import { Link } from "react-router-dom";
import {
  ArrowRight,
  Clock,
  Lock,
  ShieldCheck,
  Stethoscope,
  Upload,
  Users,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Container } from "@/components/layout/container";
import { Brand } from "@/components/layout/brand";

/**
 * Public landing page. Marketing-oriented: explains the value prop for both
 * sides of the marketplace and routes to registration by role.
 */
export function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="bg-gradient-to-b from-primary-50/60 to-background">
        <Container size="xl" className="flex flex-col items-center gap-6 py-20 text-center lg:py-28">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
            Verified pharmacies only
          </span>
          <h1 className="max-w-3xl text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
            Find your medicine,{" "}
            <span className="text-primary">faster</span>.
          </h1>
          <p className="max-w-xl text-lg text-muted-foreground">
            Post a photo of your prescription and get responses from verified
            pharmacists nearby — anonymously, in minutes.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg" rightIcon={<ArrowRight className="h-4 w-4" />}>
              <Link to="/register">I need medicine</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/register-pharmacist">I’m a pharmacist</Link>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Already have an account?{" "}
            <Link to="/login" className="font-medium text-primary hover:underline">
              Sign in
            </Link>
          </p>
        </Container>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-it-works" className="py-16 lg:py-24">
        <Container size="xl">
          <div className="mb-10 flex flex-col items-center gap-2 text-center">
            <h2 id="how-it-works" className="text-3xl font-bold tracking-tight">
              How it works
            </h2>
            <p className="max-w-lg text-muted-foreground">
              Three simple steps, end to end.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Step
              icon={Upload}
              step="1"
              title="Post your prescription"
              body="Snap a photo of your prescription and add a note. Your request stays live for 24 hours."
            />
            <Step
              icon={Stethoscope}
              step="2"
              title="Pharmacists respond"
              body="Verified pharmacists browse anonymously and reply Yes or No to your request."
            />
            <Step
              icon={ShieldCheck}
              step="3"
              title="Accept &amp; fulfil"
              body="Pick the response that works for you. Your request is fulfilled — privately and securely."
            />
          </div>
        </Container>
      </section>

      {/* Feature strip */}
      <section className="border-y border-border bg-card/50 py-16">
        <Container size="xl">
          <div className="grid gap-6 sm:grid-cols-3">
            <Feature
              icon={Lock}
              title="Privacy first"
              body="Pharmacists never see your identity; you never see theirs. Only the prescription is shared."
            />
            <Feature
              icon={Clock}
              title="Time-boxed"
              body="Each request lives 24 hours, extendable once. No lingering data, no spam."
            />
            <Feature
              icon={Users}
              title="Verified network"
              body="Every pharmacist is reviewed and approved by our admin team before they can respond."
            />
          </div>
        </Container>
      </section>

      {/* CTA */}
      <section className="py-20 text-center">
        <Container size="md" className="flex flex-col items-center gap-5">
          <Brand subtitle="Connecting patients &amp; pharmacies" className="[&_a]:pointer-events-none" />
          <h2 className="text-3xl font-bold tracking-tight">Ready to find your medicine?</h2>
          <Button asChild size="lg">
            <Link to="/register">Get started — it’s free</Link>
          </Button>
        </Container>
      </section>
    </>
  );
}

function Step({
  icon: Icon,
  step,
  title,
  body,
}: {
  icon: typeof Upload;
  step: string;
  title: string;
  body: string;
}) {
  return (
    <Card className="relative">
      <CardContent className="flex flex-col gap-3 p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <span className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            Step {step}
          </span>
        </div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{body}</p>
      </CardContent>
    </Card>
  );
}

function Feature({ icon: Icon, title, body }: { icon: typeof Upload; title: string; body: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Icon className="h-6 w-6 text-primary" aria-hidden />
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="text-sm text-muted-foreground">{body}</p>
    </div>
  );
}
