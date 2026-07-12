import { type ReactNode } from "react";
import { Construction } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/page-header";

/**
 * Shared placeholder for F1 routes whose real implementation lands in later
 * phases (F2–F5). It renders a proper page header + a clear "coming soon"
 * card so the navigation and routing can be exercised end-to-end now.
 */
export interface PagePlaceholderProps {
  title: string;
  description?: ReactNode;
  /** Which roadmap phase will implement this page. */
  phase?: string;
  /** Bullet points describing the planned functionality. */
  features?: string[];
}

export function PagePlaceholder({ title, description, phase, features }: PagePlaceholderProps) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={title} description={description} />
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-50 text-primary">
              <Construction className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <CardTitle>Under construction</CardTitle>
              <CardDescription>
                {phase
                  ? `Planned for ${phase}. This screen is scaffolded and routed in Phase F1.`
                  : "This screen is scaffolded and routed in Phase F1."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        {features && features.length > 0 ? (
          <CardContent>
            <p className="mb-2 text-sm font-medium text-foreground">Planned features</p>
            <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              {features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
          </CardContent>
        ) : null}
      </Card>
    </div>
  );
}
