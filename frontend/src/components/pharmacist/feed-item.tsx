import { memo } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, CreditCard, FileText, Phone as PhoneIcon } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { Card, CardContent } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { RequestStatusPill, RequestTypeBadge } from "@/components/ui/status-pill";
import { isFullPrescription, type PharmacistRequestView } from "@/lib/pharmacist";
import type { ResponseStatus } from "@/types/domain";
import { useI18n } from "@/i18n";

export interface FeedItemProps {
  /** Privacy-safe request view (no patient identity). */
  request: PharmacistRequestView;
  /** The pharmacist's own response, when known this session. */
  myResponse?: ResponseStatus | null;
}

/**
 * Anonymous feed card (F4.1) for the pharmacist request feed.
 *
 * Displays ONLY: description, status, expires_at (countdown), created_at. The
 * whole card links to the detail view. No patient identity is ever rendered —
 * the view model carries none of it by construction.
 *
 * Memoised so a parent re-render (e.g. React Query polling refetch returning
 * the same data) doesn't re-render every visible card. The two props
 * (`request`, `myResponse`) come from stable React Query cache references,
 * so the default shallow comparator is sufficient.
 */
export const FeedItem = memo(function FeedItem({ request, myResponse }: FeedItemProps) {
  const { t } = useI18n();
  const description = request.description?.trim();
  const isFullRx = isFullPrescription(request);
  const isActive = request.status === "active";

  return (
    <Card className="transition-colors hover:border-primary/40 focus-within:border-primary/40">
      <CardContent className="p-4">
        <Link
          to={`/pharmacist/request/${request.id}`}
          className="flex flex-col gap-3 focus-visible:outline-none"
        >
          <div className="flex items-start justify-between gap-3">
            {isFullRx ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-sm font-semibold text-primary"
                data-testid="feed-item-full-prescription"
              >
                <FileText className="h-4 w-4" aria-hidden />
                {t("pharmacist.feedItem.fullPrescription")}
              </span>
            ) : (
              <span className="line-clamp-2 min-w-0 text-sm font-semibold text-foreground">
                {description}
              </span>
            )}
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          </div>

          {request.patientPhone ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <PhoneIcon className="h-3 w-3 shrink-0" aria-hidden />
              <span>{request.patientPhone}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <RequestStatusPill status={request.status} />
            <RequestTypeBadge requestType={request.requestType} />
            {isActive ? (
              <Countdown expiresAt={request.expiresAt} className="text-xs" />
            ) : (
              <span className="text-xs text-muted-foreground">
                {formatRelative(request.expiresAt)}
              </span>
            )}
            {request.withChifa ? (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
              >
                <CreditCard className="h-3 w-3" aria-hidden />
                {t("pharmacist.feedItem.withChifa")}
              </span>
            ) : null}
            {myResponse ? (
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                  myResponse === "YES"
                    ? "bg-success/15 text-success"
                    : "bg-danger/10 text-danger",
                )}
              >
                {myResponse === "YES" ? t("pharmacist.feedItem.youAvailable") : t("pharmacist.feedItem.youNotAvailable")}
              </span>
            ) : null}
          </div>

          <span className="text-xs text-muted-foreground">
            {t("pharmacist.feedItem.posted", { relativeTime: formatRelative(request.createdAt) })}
          </span>
        </Link>
      </CardContent>
    </Card>
  );
});
