import { Check, Clock, PackageCheck, X } from "lucide-react";

import { cn } from "@/lib/cn";
import type { MedicationRequestRead } from "@/types/domain";
import { useI18n } from "@/i18n";

/**
 * Visual request timeline (F3.11).
 *
 * State-aware: a fulfilled request shows all five steps complete; an active one
 * shows "Created" done and the rest pending; an expired one marks the expiry
 * step. Built with semantic list markup and aria-current on the active step.
 */
export interface RequestTimelineProps {
  request: MedicationRequestRead;
  /** Number of responses received (drives the "Responses received" step). */
  responseCount?: number;
}

type StepStatus = "done" | "current" | "pending" | "failed";

interface Step {
  key: string;
  label: string;
  status: StepStatus;
}

export function RequestTimeline({ request, responseCount = 0 }: RequestTimelineProps) {
  const { t } = useI18n();

  const steps: Step[] = [
    { key: "created", label: t("patient.timeline.created"), status: "done" },
    {
      key: "responses",
      label: t("patient.timeline.responsesReceived"),
      status:
        request.status === "fulfilled" || responseCount > 0
          ? "done"
          : request.status === "active"
            ? "current"
            : "pending",
    },
    {
      key: "accepted",
      label: t("patient.timeline.accepted"),
      status:
        request.status === "fulfilled"
          ? "done"
          : request.status === "active" && responseCount > 0
            ? "current"
            : "pending",
    },
    {
      key: "fulfilled",
      label: t("patient.timeline.fulfilled"),
      status:
        request.status === "fulfilled"
          ? "done"
          : request.status === "expired"
            ? "pending"
            : "pending",
    },
  ];

  // For an expired request, append an "expired" terminal step.
  if (request.status === "expired") {
    steps.push({
      key: "expired",
      label: t("patient.timeline.expired"),
      status: "failed",
    });
  }

  return (
    <ol className="flex flex-col gap-0">
      {steps.map((step, i) => {
        const isLast = i === steps.length - 1;
        return (
          <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0">
            {/* Connector line */}
            {!isLast ? (
              <span
                aria-hidden
                className={cn(
                  "absolute left-[14px] top-7 h-[calc(100%-1rem)] w-0.5",
                  step.status === "done" ? "bg-primary" : "bg-border",
                )}
              />
            ) : null}
            <TimelineDot status={step.status} />
            <div className="flex flex-col gap-0.5 pt-0.5">
              <span
                aria-current={step.status === "current" ? "step" : undefined}
                className={cn(
                  "text-sm font-medium",
                  step.status === "done"
                    ? "text-foreground"
                    : step.status === "current"
                      ? "text-primary"
                      : step.status === "failed"
                        ? "text-warning"
                        : "text-muted-foreground",
                )}
              >
                {step.label}
              </span>
              <span className="text-xs text-muted-foreground">
                <StepCaption step={step} request={request} responseCount={responseCount} t={t} />
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function TimelineDot({ status }: { status: StepStatus }) {
  const cls = {
    done: "bg-primary text-primary-foreground",
    current: "bg-primary-50 text-primary ring-2 ring-primary",
    pending: "bg-muted text-muted-foreground",
    failed: "bg-warning/15 text-warning",
  }[status];

  return (
    <span
      className={cn(
        "relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
        cls,
      )}
      aria-hidden
    >
      {status === "done" ? (
        <Check className="h-3.5 w-3.5" />
      ) : status === "failed" ? (
        <X className="h-3.5 w-3.5" />
      ) : status === "current" ? (
        <Clock className="h-3.5 w-3.5" />
      ) : (
        <PackageCheck className="h-3.5 w-3.5" />
      )}
    </span>
  );
}

function StepCaption({
  step,
  request,
  responseCount,
  t,
}: {
  step: Step;
  request: MedicationRequestRead;
  responseCount: number;
  t: (k: string, p?: Record<string, string | number>) => string;
}) {
  switch (step.key) {
    case "responses":
      return (
        <>{responseCount > 0 ? `${responseCount} pharmacies responded` : t("patient.timeline.awaiting")}</>
      );
    case "accepted":
      return <>{request.status === "fulfilled" ? "You accepted a response" : t("patient.timeline.pendingAccept")}</>;
    case "fulfilled":
      return <>{request.status === "fulfilled" ? "Complete" : "—"} </>;
    case "expired":
      return <>This request expired before you accepted a response</>;
    case "created":
    default:
      return <>Submitted</>;
  }
}
