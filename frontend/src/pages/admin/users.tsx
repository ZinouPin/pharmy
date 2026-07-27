import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  Search,
  ShieldOff,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import {
  useAdminUsers,
  useSuspendUser,
  useReactivateUser,
  useDeleteUser,
  useClientFilter,
} from "@/hooks/useAdmin";
import { useAuth } from "@/auth";
import { useI18n } from "@/i18n";
import { formatDateTime } from "@/lib/time";
import { USER_ROLE_LABEL_KEY, USER_STATUS_META } from "@/lib/domain";
import type { AdminUserListItem, UserRole, UserStatus } from "@/types/domain";

const PAGE_SIZE = 10;
const ROLES: (UserRole | undefined)[] = [undefined, "patient", "pharmacist", "admin"];
const STATUSES: (UserStatus | undefined)[] = [undefined, "active", "pending", "approved", "rejected", "suspended"];

/** User management page (F5.4) — /admin/users */
export function AdminUsersPage() {
  const { t } = useI18n();
  const { user: currentUser } = useAuth();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<UserRole | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState<UserStatus | undefined>(undefined);
  const [offset, setOffset] = useState(0);

  const { data: users, isLoading, isError, refetch } = useAdminUsers({
    role: roleFilter,
    status: statusFilter,
    limit: PAGE_SIZE,
    offset,
  });

  const filtered = useClientFilter(users, search, "name", "phone", "id");

  const suspend = useSuspendUser();
  const reactivate = useReactivateUser();
  const deleteUser = useDeleteUser();

  const [pendingAction, setPendingAction] = useState<{
    type: "suspend" | "reactivate" | "delete";
    user: AdminUserListItem;
  } | null>(null);

  const resetOffset = useCallback(() => setOffset(0), []);

  const handleRoleChange = useCallback(
    (role: UserRole | undefined) => {
      setRoleFilter(role);
      resetOffset();
    },
    [resetOffset],
  );

  const handleStatusChange = useCallback(
    (status: UserStatus | undefined) => {
      setStatusFilter(status);
      resetOffset();
    },
    [resetOffset],
  );

  const canSuspend = useCallback(
    (userId: string) => currentUser?.id !== userId,
    [currentUser],
  );

  // Delete is forbidden on self and on admin accounts (backend enforces both;
  // the UI mirrors so admins don't see a button that will 400).
  const canDelete = useCallback(
    (u: AdminUserListItem) =>
      currentUser?.id !== u.id && u.role !== "admin",
    [currentUser],
  );

  const handleSuspend = useCallback((u: AdminUserListItem) => {
    setPendingAction({ type: "suspend", user: u });
  }, []);

  const handleReactivate = useCallback((u: AdminUserListItem) => {
    setPendingAction({ type: "reactivate", user: u });
  }, []);

  const handleDelete = useCallback((u: AdminUserListItem) => {
    setPendingAction({ type: "delete", user: u });
  }, []);

  const confirmAction = () => {
    if (!pendingAction) return;
    const { type, user } = pendingAction;
    if (type === "delete") {
      void deleteUser.mutateAsync(user.id).then(() => setPendingAction(null));
      return;
    }
    const fn = type === "suspend" ? suspend.mutateAsync : reactivate.mutateAsync;
    void fn(user.id).then(() => setPendingAction(null));
  };

  const hasMore = users && users.length === PAGE_SIZE;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("admin.users.title")}
        description={t("admin.users.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Filters */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <Input
            type="search"
            className="flex-1"
            size="sm"
            startIcon={<Search className="h-4 w-4" />}
            placeholder={t("admin.users.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search users"
          />
          <div className="flex gap-2">
            <FilterSelect
              label={t("admin.users.roleLabel")}
              value={roleFilter}
              options={ROLES.map((r) => ({
                value: r,
                label: r ? t(USER_ROLE_LABEL_KEY[r]) : t("admin.users.all"),
              }))}
              onChange={handleRoleChange}
            />
            <FilterSelect
              label={t("admin.users.statusLabel")}
              value={statusFilter}
              options={STATUSES.map((s) => ({
                value: s,
                label: s ? t(USER_STATUS_META[s].labelKey) : t("admin.users.all"),
              }))}
              onChange={handleStatusChange}
            />
          </div>
        </CardContent>
      </Card>

      {/* User list */}
      {isLoading && !users ? (
        <UsersSkeleton />
      ) : isError ? (
        <ErrorState
          description="We couldn't load the user list."
          action={
            <button onClick={() => void refetch()} className="text-sm font-medium text-primary hover:underline">
              Try again
            </button>
          }
        />
      ) : !filtered || filtered.length === 0 ? (
        <EmptyState
          title={search ? t("admin.users.noResults") : t("admin.users.emptyTitle")}
          icon={Users}
        />
      ) : (
        <>
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm" role="table">
                <thead className="sticky top-0 bg-card border-b border-border">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.users.name")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.users.phone")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.users.role")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.users.status")}</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.users.created")}</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">{t("admin.users.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => {
                    const statusMeta = USER_STATUS_META[u.status] ?? { labelKey: "admin.users.unknown", tone: "neutral" as const };
                    return (
                      <tr key={u.id} className="border-b border-border/60 last:border-b-0 transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-medium">{u.name}</td>
                        <td className="px-4 py-3">
                          <Link
                            to={`/admin/users/${u.id}`}
                            className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                          >
                            {u.phone}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone="neutral" variant="soft">{t(USER_ROLE_LABEL_KEY[u.role])}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={statusMeta.tone} variant="soft">{t(statusMeta.labelKey)}</Badge>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{formatDateTime(u.created_at)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <Button asChild variant="ghost" size="sm" aria-label={`View ${u.phone}`}>
                              <Link to={`/admin/users/${u.id}`}>
                                <Eye className="h-4 w-4" aria-hidden />
                              </Link>
                            </Button>
                            {u.status === "active" || u.status === "approved" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Suspend ${u.phone}`}
                                disabled={!canSuspend(u.id)}
                                onClick={() => handleSuspend(u)}
                                title={!canSuspend(u.id) ? t("admin.users.selfSuspend") : undefined}
                              >
                                <ShieldOff className="h-4 w-4 text-danger" aria-hidden />
                              </Button>
                            ) : u.status === "suspended" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Reactivate ${u.phone}`}
                                onClick={() => handleReactivate(u)}
                              >
                                <ShieldCheck className="h-4 w-4 text-success" aria-hidden />
                              </Button>
                            ) : null}
                            {canDelete(u) ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Delete ${u.phone}`}
                                onClick={() => handleDelete(u)}
                                title={t("admin.users.deleteHint")}
                              >
                                <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Pagination */}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              Showing {offset + 1}–{offset + filtered.length}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                {t("admin.audit.prev")}
              </Button>
              {hasMore ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOffset((o) => o + PAGE_SIZE)}
                >
                  {t("admin.audit.next")}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              ) : null}
            </div>
          </div>
        </>
      )}

      {/* Suspend confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "suspend"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.suspendConfirmTitle")}
        description={t("admin.users.suspendConfirmBody")}
        confirmLabel={t("admin.users.suspend")}
        tone="danger"
        loading={suspend.isPending}
        onConfirm={confirmAction}
      />

      {/* Reactivate confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "reactivate"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.reactivateConfirmTitle")}
        description={t("admin.users.reactivateConfirmBody")}
        confirmLabel={t("admin.users.reactivate")}
        tone="success"
        loading={reactivate.isPending}
        onConfirm={confirmAction}
      />

      {/* Delete confirmation */}
      <ConfirmDialog
        open={pendingAction?.type === "delete"}
        onOpenChange={(o) => !o && setPendingAction(null)}
        title={t("admin.users.deleteConfirmTitle")}
        description={t("admin.users.deleteConfirmBody")}
        confirmLabel={t("admin.users.delete")}
        tone="danger"
        loading={deleteUser.isPending}
        onConfirm={confirmAction}
      />
    </div>
  );
}

/* --------------------------------------------------- helpers */

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: { value: T | undefined; label: string }[];
  onChange: (value: T | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <Select
        selectSize="sm"
        className="w-auto min-w-[120px]"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? (e.target.value as T) : undefined)}
        aria-label={label}
      >
        {options.map((o) => (
          <option key={String(o.value ?? "")} value={o.value ?? ""}>
            {o.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

function UsersSkeleton() {
  return (
    <Card>
      <CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border">
            <tr>
                {["Name", "Phone", "Role", "Status", "Created", "Actions"].map((h) => (
                  <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-b border-border/60">
                  {Array.from({ length: 6 }).map((_, j) => (
                  <td key={j} className="px-4 py-3">
                    <Skeleton className="h-4 w-full max-w-[120px]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
