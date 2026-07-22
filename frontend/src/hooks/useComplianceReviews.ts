import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { complianceReviewsApi, keys } from "@/api";
import type { ComplianceReviewApprovedResponse, ComplianceReviewRedactResponse, MessageResponse } from "@/types/domain";

export function useComplianceReviews(limit = 100, offset = 0) {
  return useQuery({
    queryKey: keys.admin.complianceReviews(limit, offset),
    queryFn: () => complianceReviewsApi.list(limit, offset),
    refetchInterval: 15_000,
  });
}

export function useComplianceReviewDetail(reviewId: string) {
  return useQuery({
    queryKey: keys.admin.complianceReviewDetail(reviewId),
    queryFn: () => complianceReviewsApi.detail(reviewId),
    enabled: !!reviewId,
    refetchInterval: 30_000,
  });
}

export function useApproveComplianceReview() {
  const queryClient = useQueryClient();
  return useMutation<ComplianceReviewApprovedResponse, Error, string>({
    mutationFn: (reviewId) => complianceReviewsApi.approve(reviewId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.complianceReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

export function useRedactComplianceReview() {
  const queryClient = useQueryClient();
  return useMutation<ComplianceReviewRedactResponse, Error, { reviewId: string; image: File }>({
    mutationFn: ({ reviewId, image }) => complianceReviewsApi.redact(reviewId, image),
    onSettled: (_data, _error, { reviewId }) => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.complianceReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.complianceReviewDetail(reviewId) });
    },
  });
}

export function useRejectComplianceReview() {
  const queryClient = useQueryClient();
  return useMutation<MessageResponse, Error, { reviewId: string; reason?: string }>({
    mutationFn: ({ reviewId, reason }) => complianceReviewsApi.reject(reviewId, reason),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.complianceReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

export function useHeartbeatComplianceReview() {
  return useMutation({
    mutationFn: (reviewId: string) => complianceReviewsApi.heartbeat(reviewId),
  });
}
