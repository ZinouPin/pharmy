import { memo } from "react";
import { Link } from "react-router-dom";
import { CreditCard, FileText, Phone as PhoneIcon, Pill } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { Card, CardContent } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { RequestStatusPill, RequestTypeBadge } from "@/components/ui/status-pill";
import { RequestBanner } from "@/components/pharmacist/request-banner";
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
 * Banner language: icon tile | headline | illustration | chevron, with
 * the request facts in the chip strip. Unanswered active requests get
 * the "New" pill + generic CTA headline; everything else headlines the
 * request content itself.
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
  const isNew = isActive && !myResponse;
  // Active requests always headline the generic banner title. The
  // full-prescription chip moves into the chip strip on active cards
  // (the persisted prescription_mode still wins — stale legacy text
  // never leaks as a title or a description line).
  const showDescriptionLine = isActive && !!description && !isFullRx;
  const posted = t("pharmacist.feedItem.posted", {
    relativeTime: formatRelative(request.createdAt),
  });

  return (
    <Card className="group animate-fade-in transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-within:border-primary/40">
      <CardContent className="p-4 sm:p-5">
        <Link
          to={`/pharmacist/request/${request.id}`}
          className="flex flex-col focus-visible:outline-none"
        >
          <RequestBanner
            icon={
              isFullRx ? (
                <FileText className="h-6 w-6" aria-hidden />
              ) : (
                <Pill className="h-6 w-6" aria-hidden />
              )
            }
            isNew={isNew}
            newLabel={t("pharmacist.feedItem.bannerNew")}
            title={
              isActive ? (
                isFullRx
                  ? t("pharmacist.feedItem.bannerTitlePrescription")
                  : t("pharmacist.feedItem.bannerTitle")
              ) : isFullRx ? (
                <span
                  className="inline-flex w-fit items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-sm font-semibold text-primary"
                  data-testid="feed-item-full-prescription"
                >
                  <FileText className="h-4 w-4" aria-hidden />
                  {t("pharmacist.feedItem.fullPrescription")}
                </span>
              ) : (
                <span className="line-clamp-2">{description}</span>
              )
            }
            subtitle={
              isActive ? (
                <>
                  {t("pharmacist.feedItem.bannerSubtitlePrefix")}
                  <span className="font-medium text-primary">
                    {t("pharmacist.feedItem.bannerSubtitleHighlight")}
                  </span>
                </>
              ) : (
                posted
              )
            }
            chips={
              <>
                <RequestStatusPill status={request.status} />
                {isActive && isFullRx ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                    data-testid="feed-item-full-prescription"
                  >
                    <FileText className="h-3 w-3" aria-hidden />
                    {t("pharmacist.feedItem.fullPrescription")}
                  </span>
                ) : (
                  <RequestTypeBadge requestType={request.requestType} />
                )}
                {isActive ? (
                  <Countdown expiresAt={request.expiresAt} className="text-xs" />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {formatRelative(request.expiresAt)}
                  </span>
                )}
                {request.withChifa ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    <CreditCard className="h-3 w-3" aria-hidden />
                    {t("pharmacist.feedItem.withChifa")}
                  </span>
                ) : null}
                {isActive ? (
                  <span className="text-xs text-muted-foreground">{posted}</span>
                ) : null}
                {myResponse ? (
                  <span
                    className={cn(
                      "ms-auto inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                      myResponse === "YES"
                        ? "bg-success/15 text-success"
                        : "bg-danger/10 text-danger",
                    )}
                  >
                    {myResponse === "YES"
                      ? t("pharmacist.feedItem.youAvailable")
                      : t("pharmacist.feedItem.youNotAvailable")}
                  </span>
                ) : null}
              </>
            }
          >
            {showDescriptionLine ? (
              <p className="mt-2 line-clamp-2 text-sm font-medium text-foreground">
                {description}
              </p>
            ) : null}
            {request.patientPhone ? (
              <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <PhoneIcon className="h-3 w-3 shrink-0" aria-hidden />
                <span dir="ltr">{request.patientPhone}</span>
              </div>
            ) : null}
          </RequestBanner>
        </Link>
      </CardContent>
    </Card>
  );
});
