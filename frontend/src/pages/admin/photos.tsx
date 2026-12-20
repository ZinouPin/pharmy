import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImageIcon, Loader2 } from "lucide-react";

import { adminOperationsApi, adminPhotosApi, keys } from "@/api";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { LoadingSpinner } from "@/components/ui/spinner";
import { useI18n } from "@/i18n";
import type { AdminPhotoPreviewItem } from "@/types/domain";
import { PhotoPurgeActions } from "@/features/settings/PhotoPurgeActions";

const PAGE_SIZE = 100;

type Scope = "stale" | "all";

export function AdminPhotosPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<Scope>("stale");
  const [offset, setOffset] = useState(0);
  const [previewItem, setPreviewItem] = useState<AdminPhotoPreviewItem | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: keys.admin.photosPreview({ scope, offset, limit: PAGE_SIZE }),
    queryFn: () => adminPhotosApi.preview({ scope, offset, limit: PAGE_SIZE }),
  });

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;
  const currentPage = offset / PAGE_SIZE + 1;

  const refresh = () => {
    void refetch();
    queryClient.invalidateQueries({ queryKey: keys.admin.photoPurgeImpact() });
  };

  const switchScope = (s: Scope) => {
    setScope(s);
    setOffset(0);
  };

  return (
    <div data-page="admin-photos" className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.photos.title")}
        description={t("admin.photos.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={refresh}>
            {t("admin.system.refresh")}
          </Button>
        }
      />

      {/* Scope tabs */}
      <div className="flex gap-2" role="tablist" aria-label="Photo scope">
        <Button
          variant={scope === "stale" ? "default" : "outline"}
          size="sm"
          role="tab"
          aria-selected={scope === "stale"}
          onClick={() => switchScope("stale")}
        >
          {t("admin.photos.scopeStale")}
        </Button>
        <Button
          variant={scope === "all" ? "default" : "outline"}
          size="sm"
          role="tab"
          aria-selected={scope === "all"}
          onClick={() => switchScope("all")}
        >
          {t("admin.photos.scopeAll")}
        </Button>
      </div>

      {/* Table */}
      <div className="rounded-md border">
        {isLoading ? (
          <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
            <LoadingSpinner size="sm" className="mr-2" />
            {t("admin.photos.loading")}
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <span>{t("admin.photos.error")}</span>
            <Button variant="outline" size="sm" onClick={refresh}>
              {t("common.retry")}
            </Button>
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            {t("admin.photos.empty")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tableCreatedAt")}</th>
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tableAge")}</th>
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tableRequestId")}</th>
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tableFilename")}</th>
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tablePatientName")}</th>
                  <th className="px-3 py-2 font-medium">{t("admin.photos.tablePatientPhone")}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr
                    key={item.request_id}
                    className="cursor-pointer border-b last:border-0 hover:bg-muted/20"
                    onClick={() => setPreviewItem(item)}
                  >
                    <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums">
                      {formatAge(item.age_seconds)}
                    </td>
                    <td className="max-w-[120px] truncate px-3 py-2 font-mono text-xs">
                      {item.request_id}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2 text-xs">
                      {item.image_path.split("/").pop()}
                    </td>
                    <td className="px-3 py-2 text-xs">{item.patient_name}</td>
                    <td className="px-3 py-2 text-xs">{item.patient_phone}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {data && data.items.length > 0 ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t("admin.photos.pageOf", { current: currentPage, total: totalPages })}</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
            >
              {t("admin.photos.prevPage")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={offset + PAGE_SIZE >= data.total}
              onClick={() => setOffset((o) => o + PAGE_SIZE)}
            >
              {t("admin.photos.nextPage")}
            </Button>
          </div>
        </div>
      ) : null}

      <PhotoPurgeActions disabled={isLoading} />

      {/* Image preview dialog */}
      <Dialog open={previewItem != null} onOpenChange={(o) => !o && setPreviewItem(null)}>
        <DialogContent className="max-w-3xl">
          {previewItem ? <PhotoPreviewContent item={previewItem} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function PhotoPreviewContent({ item }: { item: AdminPhotoPreviewItem }) {
  const { t } = useI18n();
  const imageUrl = adminOperationsApi.requestImageUrl(item.request_id);
  const [imgError, setImgError] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">
        {t("admin.photos.dialogTitle", { id: item.request_id.slice(0, 8) })}
      </h2>
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span>{t("admin.photos.tablePatientName")}: {item.patient_name}</span>
        <span>{t("admin.photos.tablePatientPhone")}: {item.patient_phone}</span>
      </div>
      {imgError ? (
        <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
          <ImageIcon className="mr-2 h-5 w-5 opacity-40" aria-hidden />
          {t("admin.photos.error")}
        </div>
      ) : (
        <img
          src={imageUrl}
          alt={`Prescription photo for ${item.request_id}`}
          className="max-h-[70vh] w-full rounded-md object-contain"
          onError={() => setImgError(true)}
        />
      )}
    </div>
  );
}
