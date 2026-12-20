import { useNavigate } from "react-router-dom";

import { useComplianceReviews } from "@/hooks/useComplianceReviews";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { toHttpError } from "@/api/client";

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: 5 }).map((_, i) => (
        <Card key={i}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-1">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
              <Skeleton className="h-6 w-16 rounded-full" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function AdminComplianceReviewsListPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useComplianceReviews();

  if (isLoading && !data) return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Compliance Reviews" description="AI-flagged psychotropic prescription reviews." />
      <ListSkeleton />
    </div>
  );

  if (isError || !data) {
    const httpError = error ? toHttpError(error) : null;
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Compliance Reviews" description="AI-flagged psychotropic prescription reviews." />
        <ErrorState
          description="We couldn't load the compliance reviews."
          requestId={httpError?.requestId}
          action={
            <button onClick={() => void refetch()} className="text-sm font-medium text-primary hover:underline">
              Try again
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Compliance Reviews" description="AI-flagged psychotropic prescription reviews." />

      {data.total === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 p-8 text-center">
            <p className="text-sm text-muted-foreground">No pending compliance reviews.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{data.total} pending review(s)</p>
          {data.items.map((item) => (
            <Card
              key={item.id}
              className="cursor-pointer transition-colors hover:border-primary/30"
              onClick={() => navigate(`/admin/compliance-reviews/${item.id}`)}
            >
              <CardContent className="flex items-center justify-between p-4">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{item.patient_name}</span>
                  <span className="text-xs text-muted-foreground">{item.patient_phone}</span>
                  <span className="text-xs text-muted-foreground">
                    Submitted {Math.floor(item.waiting_seconds / 60)}m ago
                    {item.lock?.locked_by_name ? ` — Locked by ${item.lock.locked_by_name}` : ""}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="text-xs text-muted-foreground">
                    {Math.floor(item.seconds_remaining / 60)}m remaining
                  </span>
                  {item.lock?.is_current_admin ? (
                    <span className="text-xs font-medium text-primary">You are reviewing</span>
                  ) : null}
                  {item.compliance_provider ? (
                    <span className="text-xs text-muted-foreground">AI: {item.compliance_provider}</span>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
