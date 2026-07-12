import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { keys, notificationsApi } from "@/api";
import type { HttpError } from "@/api/client";
import type { MarkAllReadResult, NotificationRead } from "@/types/domain";

interface MarkReadCtx {
  previousLists: [readonly unknown[], NotificationRead[] | undefined][];
  previousCount: { unread_count: number } | undefined;
}

interface MarkAllReadCtx {
  previousLists: [readonly unknown[], NotificationRead[] | undefined][];
  previousCount: { unread_count: number } | undefined;
}

export function useUnreadCount() {
  return useQuery({
    queryKey: keys.notifications.unreadCount(),
    queryFn: () => notificationsApi.unreadCount(),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useNotifications(limit = 25, offset = 0) {
  return useQuery({
    queryKey: keys.notifications.list(limit, offset),
    queryFn: () => notificationsApi.list(limit, offset),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();

  return useMutation<NotificationRead, HttpError, string, MarkReadCtx>({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: keys.notifications.all });
      const previousLists = queryClient.getQueriesData<NotificationRead[]>({
        queryKey: keys.notifications.all,
      });
      const previousCount = queryClient.getQueryData<{
        unread_count: number;
      }>(keys.notifications.unreadCount());

      for (const [key, data] of previousLists) {
        if (!Array.isArray(data)) continue;
        queryClient.setQueryData<NotificationRead[]>(
          key,
          data.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
        );
      }

      if (previousCount && typeof previousCount.unread_count === "number") {
        queryClient.setQueryData(keys.notifications.unreadCount(), {
          unread_count: Math.max(0, previousCount.unread_count - 1),
        });
      }

      return { previousLists, previousCount };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previousLists) {
        for (const [key, data] of ctx.previousLists) {
          queryClient.setQueryData(key, data);
        }
      }
      if (ctx?.previousCount) {
        queryClient.setQueryData(
          keys.notifications.unreadCount(),
          ctx.previousCount,
        );
      }
    },
    // Skip aggressive refetch in onSettled. The optimistic update in
    // onMutate is sufficient for UI. Forcing a refetch here can race with
    // uncommitted server transactions (e.g. a notification pushed via SSE
    // whose outer DB transaction hasn't committed yet). The refetch would
    // return stale data and overwrite the optimistic cache.
    onSettled: () => {},
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();

  return useMutation<MarkAllReadResult, HttpError, void, MarkAllReadCtx>({
    mutationFn: () => notificationsApi.markAllRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: keys.notifications.all });
      const previousLists = queryClient.getQueriesData<NotificationRead[]>({
        queryKey: keys.notifications.all,
      });
      const previousCount = queryClient.getQueryData<{
        unread_count: number;
      }>(keys.notifications.unreadCount());

      for (const [key, data] of previousLists) {
        if (!Array.isArray(data)) continue;
        queryClient.setQueryData<NotificationRead[]>(
          key,
          data.map((n) => (n.is_read ? n : { ...n, is_read: true })),
        );
      }

      queryClient.setQueryData(keys.notifications.unreadCount(), {
        unread_count: 0,
      });

      return { previousLists, previousCount };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previousLists) {
        for (const [key, data] of ctx.previousLists) {
          queryClient.setQueryData(key, data);
        }
      }
      if (ctx?.previousCount) {
        queryClient.setQueryData(
          keys.notifications.unreadCount(),
          ctx.previousCount,
        );
      }
    },
    onSettled: () => {},
  });
}
