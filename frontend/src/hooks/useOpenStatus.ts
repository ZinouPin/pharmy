/**
 * Pharmacist manual open-status hooks (Open Services).
 *
 * Read is enabled only for approved pharmacists (the endpoint 403s
 * otherwise — same gate as usePharmacistProfile). The toggle mutation
 * writes through `setQueryData` and broadcasts the open-services prefix
 * so other tabs refresh.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { keys } from "@/api/keys";
import { presenceApi } from "@/api/openServices";
import type { HttpError } from "@/api/client";
import type { UserRole } from "@/types/domain";
import { bus } from "@/lib/crossTab";
import { useI18n } from "@/i18n";

export function useOpenStatus(
  role: UserRole | null | undefined,
  status?: string | null,
) {
  return useQuery({
    queryKey: keys.openServices.status(),
    queryFn: () => presenceApi.getOpenStatus(),
    enabled: role === "pharmacist" && status === "approved",
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useUpdateOpenStatus() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (isOpen: boolean) => presenceApi.setOpenStatus(isOpen),
    onSuccess: (data) => {
      queryClient.setQueryData(keys.openServices.status(), data);
      bus.emit([keys.openServices.all]);
    },
    onError: (error: HttpError) => {
      toast.error(error.message || t("openServices.statusSaveError"));
    },
  });
}
