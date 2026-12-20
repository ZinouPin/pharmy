import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { keys, manualReviewsApi } from "@/api";
import type { ManualReviewApprovedResponse, ManualReviewRedactResponse, MessageResponse } from "@/types/domain";

export function useManualReviews(limit = 100, offset = 0) {
  return useQuery({
    queryKey: keys.admin.manualReviews(limit, offset),
    queryFn: () => manualReviewsApi.list(limit, offset),
    refetchInterval: 15_000,
  });
}

export function useManualReviewDetail(reviewId: string) {
  return useQuery({
    queryKey: keys.admin.manualReviewDetail(reviewId),
    queryFn: () => manualReviewsApi.detail(reviewId),
    enabled: !!reviewId,
    refetchInterval: 30_000,
  });
}

export function useApproveManualReview() {
  const queryClient = useQueryClient();
  return useMutation<ManualReviewApprovedResponse, Error, string>({
    mutationFn: (reviewId) => manualReviewsApi.approve(reviewId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.manualReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

export function useApproveManualReviewWithEdit() {
  const queryClient = useQueryClient();
  return useMutation<ManualReviewApprovedResponse, Error, { reviewId: string; image: File }>({
    mutationFn: ({ reviewId, image }) => manualReviewsApi.approveWithEdit(reviewId, image),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.manualReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

export function useRedactManualReview() {
  const queryClient = useQueryClient();
  return useMutation<ManualReviewRedactResponse, Error, { reviewId: string; image: File }>({
    mutationFn: ({ reviewId, image }) => manualReviewsApi.redact(reviewId, image),
    onSettled: (_data, _error, { reviewId }) => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.manualReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.manualReviewDetail(reviewId) });
    },
  });
}

export function useRejectManualReview() {
  const queryClient = useQueryClient();
  return useMutation<MessageResponse, Error, { reviewId: string; reason?: string }>({
    mutationFn: ({ reviewId, reason }) => manualReviewsApi.reject(reviewId, reason),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.admin.manualReviews(100, 0) });
      void queryClient.invalidateQueries({ queryKey: keys.admin.dashboard() });
    },
  });
}

export function useHeartbeatManualReview() {
  return useMutation({
    mutationFn: (reviewId: string) => manualReviewsApi.heartbeat(reviewId),
  });
}
