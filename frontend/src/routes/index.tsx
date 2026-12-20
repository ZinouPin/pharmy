import { lazy, Suspense } from "react";
import {
  Navigate,
  Outlet,
  createBrowserRouter,
  createMemoryRouter,
  type RouteObject,
} from "react-router-dom";
const SessionExpiredDialog = lazy(() =>
  import("@/components/feedback/session-expired-dialog").then((m) => ({
    default: m.SessionExpiredDialog,
  })),
);

import type * as PatientPagesModule from "@/pages/patient/pages";
import type * as PharmacistPagesModule from "@/pages/pharmacist/pages";

import { PublicRoute, RoleRoute } from "@/routes/guards";
import { PharmacistStatusGate } from "@/routes/guards/status-gate";
import { BlankLayout, PublicLayout } from "@/layouts";
import { RouteError } from "@/components/feedback/route-error";
import { LoadingState } from "@/components/ui/spinner";

const PatientLayout = lazy(() =>
  import("@/layouts/role-layouts").then((m) => ({ default: m.PatientLayout })),
);
const PharmacistLayout = lazy(() =>
  import("@/layouts/role-layouts").then((m) => ({ default: m.PharmacistLayout })),
);
const AdminLayout = lazy(() =>
  import("@/layouts/role-layouts").then((m) => ({ default: m.AdminLayout })),
);

/**
 * Route tree (F1.6 + F1.11 + F2.12 + F5.10 code-splitting).
 *
 * Feature pages are React.lazy() per area, so each role's screens land in
 * their own chunk and the initial bundle stays lean. Auth layouts are also
 * lazy so radix-vendor (dropdown-menu) isn't evaluated on public pages. A
 * Suspense boundary (RouteSuspense) shows a spinner while a chunk loads.
 *
 * Phase P2 (perf): admin pages are now lazy-imported individually rather
 * than through the `pages/admin/pages.tsx` barrel. The previous barrel
 * pulled all 14 admin page modules (96 KB chunk including operations.tsx
 * and operations-detail.tsx) on ANY admin route visit. Now `/admin/audit`
 * loads ONLY `pages/admin/audit.tsx`, etc. Each admin page is its own chunk.
 */

// Public + auth
const LandingPage = lazy(() =>
  import("@/pages/public/landing").then((m) => ({ default: m.LandingPage })),
);
const LoginPage = lazy(() =>
  import("@/pages/auth/login").then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import("@/pages/auth/register").then((m) => ({ default: m.RegisterPage })),
);
const RegisterPharmacistPage = lazy(() =>
  import("@/pages/auth/register-pharmacist").then((m) => ({ default: m.RegisterPharmacistPage })),
);
const MaintenancePage = lazy(() =>
  import("@/pages/system/maintenance").then((m) => ({ default: m.MaintenancePage })),
);
const NotFoundPage = lazy(() =>
  import("@/pages/system/not-found").then((m) => ({ default: m.NotFoundPage })),
);
const TermsPage = lazy(() =>
  import("@/pages/legal/TermsPage").then((m) => ({ default: m.TermsPage })),
);

// Patient
const PatientDashboardPage = lazy(() =>
  import("@/pages/patient/dashboard").then((m) => ({ default: m.PatientDashboardPage })),
);
const PatientNewRequestPage = lazy(() =>
  import("@/pages/patient/new-request").then((m) => ({ default: m.PatientNewRequestPage })),
);
const PatientRequestsPage = lazy(() =>
  import("@/pages/patient/requests").then((m) => ({ default: m.PatientRequestsPage })),
);
const PatientRequestDetailPage = lazy(() =>
  import("@/pages/patient/request-detail").then((m) => ({ default: m.PatientRequestDetailPage })),
);
const PatientNotificationsPage = lazy(() =>
  import("@/pages/patient/notifications").then((m) => ({ default: m.PatientNotificationsPage })),
);
const PatientOpenServicesPage = lazy(() =>
  import("@/pages/patient/open-services").then((m) => ({ default: m.PatientOpenServicesPage })),
);

// Pharmacist
const PharmacistPendingPage = lazy(() =>
  import("@/pages/pharmacist/pending").then((m) => ({ default: m.PharmacistPendingPage })),
);
const PharmacistFeedPage = lazy(() =>
  import("@/pages/pharmacist/feed").then((m) => ({ default: m.PharmacistFeedPage })),
);
const PharmacistRequestDetailPage = lazy(() =>
  import("@/pages/pharmacist/request-detail").then((m) => ({
    default: m.PharmacistRequestDetailPage,
  })),
);
const PharmacistResponsesPage = lazy(() =>
  import("@/pages/pharmacist/responses").then((m) => ({ default: m.PharmacistResponsesPage })),
);
const PharmacistAnalyticsPage = lazy(() =>
  import("@/pages/pharmacist/analytics").then((m) => ({ default: m.PharmacistAnalyticsPage })),
);
const PharmacistExchangePage = lazy(() =>
  import("@/pages/pharmacist/exchange").then((m) => ({ default: m.PharmacistExchangePage })),
);
const PharmacistExchangeDetailPage = lazy(() =>
  import("@/pages/pharmacist/exchange-detail").then((m) => ({ default: m.PharmacistExchangeDetailPage })),
);

// Admin — Phase P2: each page lazy-imported individually so each admin route
// loads ONLY its own chunk, not the 14-page admin barrel.
const AdminDashboardPage = lazy(() =>
  import("@/pages/admin/dashboard").then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminOpenServicesPage = lazy(() =>
  import("@/pages/admin/open-services").then((m) => ({ default: m.AdminOpenServicesPage })),
);
const AdminOperationsPage = lazy(() =>
  import("@/pages/admin/operations").then((m) => ({ default: m.AdminOperationsPage })),
);
const AdminApprovalsPage = lazy(() =>
  import("@/pages/admin/approvals").then((m) => ({ default: m.AdminApprovalsPage })),
);
const AdminOperationsRequestDetailPage = lazy(() =>
  import("@/pages/admin/operations-detail").then((m) => ({
    default: m.AdminOperationsRequestDetailPage,
  })),
);
const AdminManualReviewsListPage = lazy(() =>
  import("@/pages/admin/manual-reviews-list").then((m) => ({
    default: m.AdminManualReviewsListPage,
  })),
);
const AdminManualReviewDetailPage = lazy(() =>
  import("@/pages/admin/manual-review-detail").then((m) => ({
    default: m.AdminManualReviewDetailPage,
  })),
);
const AdminComplianceReviewsListPage = lazy(() =>
  import("@/pages/admin/compliance-reviews-list").then((m) => ({
    default: m.AdminComplianceReviewsListPage,
  })),
);
const AdminComplianceReviewDetailPage = lazy(() =>
  import("@/pages/admin/compliance-review-detail").then((m) => ({
    default: m.AdminComplianceReviewDetailPage,
  })),
);
const AdminPharmaciesPage = lazy(() =>
  import("@/pages/admin/pharmacies").then((m) => ({ default: m.AdminPharmaciesPage })),
);
const AdminPhotosPage = lazy(() =>
  import("@/pages/admin/photos").then((m) => ({ default: m.AdminPhotosPage })),
);
const AdminUsersPage = lazy(() =>
  import("@/pages/admin/users").then((m) => ({ default: m.AdminUsersPage })),
);
const AdminAuditPage = lazy(() =>
  import("@/pages/admin/audit").then((m) => ({ default: m.AdminAuditPage })),
);
const AdminSystemPage = lazy(() =>
  import("@/pages/admin/system").then((m) => ({ default: m.AdminSystemPage })),
);
const AdminNotificationsPage = lazy(() =>
  import("@/pages/admin/notifications").then((m) => ({ default: m.AdminNotificationsPage })),
);
const AdminSettingsPage = lazy(() =>
  import("@/pages/admin/settings").then((m) => ({ default: m.AdminSettingsPage })),
);
const AdminPharmacistDetailPage = lazy(() =>
  import("@/pages/admin/pharmacist-detail").then((m) => ({
    default: m.AdminPharmacistDetailPage,
  })),
);
const AdminUserDetailPage = lazy(() =>
  import("@/pages/admin/user-detail").then((m) => ({ default: m.AdminUserDetailPage })),
);

/** Suspense boundary for lazy route elements. */
function RouteSuspense({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<LoadingState />}>{children}</Suspense>;
}

/**
 * Root layout. The router data API only provides router context to the
 * elements rendered through the route tree, NOT to JSX siblings of
 * <RouterProvider>. SessionExpiredDialog calls useNavigate(), so it must
 * live inside the route tree — we render it here, once, alongside <Outlet/>.
 */
function RootLayout() {
  return (
    <>
      <Outlet />
      <SessionExpiredDialog />
    </>
  );
}

/** Resolve the lazy Patient page modules into elements. */
function PatientPage({
  pick,
}: {
  pick: (m: typeof PatientPagesModule) => React.ComponentType;
}) {
  const C = lazy(() => import("@/pages/patient/pages").then((m) => ({ default: pick(m) })));
  return (
    <RouteSuspense>
      <C />
    </RouteSuspense>
  );
}
function PharmacistPage({
  pick,
}: {
  pick: (m: typeof PharmacistPagesModule) => React.ComponentType;
}) {
  const C = lazy(() =>
    import("@/pages/pharmacist/pages").then((m) => ({ default: pick(m) })),
  );
  return (
    <RouteSuspense>
      <C />
    </RouteSuspense>
  );
}

const routes: RouteObject[] = [
  // Root layout: renders <Outlet/> + the global SessionExpiredDialog, so the
  // dialog (which uses useNavigate) always has router context on every route.
  {
    element: <RootLayout />,
    errorElement: <RouteError />,
    children: [
  // Public marketing surface (with public chrome)
  {
    element: <PublicLayout />,
    errorElement: <RouteError />,
    children: [
      {
        path: "/",
        element: (
          <RouteSuspense>
            <LandingPage />
          </RouteSuspense>
        ),
      },
    ],
  },

  // Full-screen auth (no chrome, anonymous only)
  {
    element: (
      <PublicRoute>
        <BlankLayout />
      </PublicRoute>
    ),
    errorElement: <RouteError />,
    children: [
      {
        path: "/login",
        element: (
          <RouteSuspense>
            <LoginPage />
          </RouteSuspense>
        ),
      },
      {
        path: "/register",
        element: (
          <RouteSuspense>
            <RegisterPage />
          </RouteSuspense>
        ),
      },
      {
        path: "/register-pharmacist",
        element: (
          <RouteSuspense>
            <RegisterPharmacistPage />
          </RouteSuspense>
        ),
      },
    ],
  },

  // Patient area
  {
    path: "/patient",
    element: (
      <RoleRoute allow="patient">
        <RouteSuspense>
          <PatientLayout />
        </RouteSuspense>
      </RoleRoute>
    ),
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/patient/dashboard" replace /> },
      {
        path: "dashboard",
        element: (
          <RouteSuspense>
            <PatientDashboardPage />
          </RouteSuspense>
        ),
      },
      {
        path: "requests",
        element: (
          <RouteSuspense>
            <PatientRequestsPage />
          </RouteSuspense>
        ),
      },
      {
        path: "request/new",
        element: (
          <RouteSuspense>
            <PatientNewRequestPage />
          </RouteSuspense>
        ),
      },
      {
        path: "request/:id",
        element: (
          <RouteSuspense>
            <PatientRequestDetailPage />
          </RouteSuspense>
        ),
      },
      {
        path: "notifications",
        element: (
          <RouteSuspense>
            <PatientNotificationsPage />
          </RouteSuspense>
        ),
      },
      {
        path: "open-services",
        element: (
          <RouteSuspense>
            <PatientOpenServicesPage />
          </RouteSuspense>
        ),
      },
      { path: "profile", element: <PatientPage pick={(m) => m.PatientProfilePage} /> },
    ],
  },

  // Pharmacist area (status-gated)
  {
    path: "/pharmacist",
    element: (
      <RoleRoute allow="pharmacist">
        <RouteSuspense>
          <PharmacistLayout />
        </RouteSuspense>
      </RoleRoute>
    ),
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/pharmacist/feed" replace /> },
      {
        element: <PharmacistStatusGate />,
        children: [
          {
            path: "feed",
            element: (
              <RouteSuspense>
                <PharmacistFeedPage />
              </RouteSuspense>
            ),
          },
          {
            path: "request/:id",
            element: (
              <RouteSuspense>
                <PharmacistRequestDetailPage />
              </RouteSuspense>
            ),
          },
          {
            path: "responses",
            element: (
              <RouteSuspense>
                <PharmacistResponsesPage />
              </RouteSuspense>
            ),
          },
          {
            path: "analytics",
            element: (
              <RouteSuspense>
                <PharmacistAnalyticsPage />
              </RouteSuspense>
            ),
          },
          {
            path: "exchange",
            element: (
              <RouteSuspense>
                <PharmacistExchangePage />
              </RouteSuspense>
            ),
          },
          {
            path: "exchange/:id",
            element: (
              <RouteSuspense>
                <PharmacistExchangeDetailPage />
              </RouteSuspense>
            ),
          },
        ],
      },
      { path: "profile", element: <PharmacistPage pick={(m) => m.PharmacistProfilePage} /> },
      {
        path: "pending",
        element: (
          <RouteSuspense>
            <PharmacistPendingPage />
          </RouteSuspense>
        ),
      },
    ],
  },

  // Admin area (desktop-first, F5.10 — all routes protected by RoleRoute allow="admin")
  {
    path: "/admin",
    element: (
      <RoleRoute allow="admin">
        <RouteSuspense>
          <AdminLayout />
        </RouteSuspense>
      </RoleRoute>
    ),
    errorElement: <RouteError />,
    children: [
      {
        index: true,
        element: (
          <RouteSuspense>
            <AdminDashboardPage />
          </RouteSuspense>
        ),
      },
      { path: "approvals", element: (
          <RouteSuspense>
            <AdminApprovalsPage />
          </RouteSuspense>
        ),
      },
      { path: "operations", element: (
          <RouteSuspense>
            <AdminOperationsPage />
          </RouteSuspense>
        ),
      },
      { path: "operations/:requestId", element: (
          <RouteSuspense>
            <AdminOperationsRequestDetailPage />
          </RouteSuspense>
        ),
      },
      { path: "manual-reviews", element: (
          <RouteSuspense>
            <AdminManualReviewsListPage />
          </RouteSuspense>
        ),
      },
      { path: "manual-reviews/:reviewId", element: (
          <RouteSuspense>
            <AdminManualReviewDetailPage />
          </RouteSuspense>
        ),
      },
      { path: "compliance-reviews", element: (
          <RouteSuspense>
            <AdminComplianceReviewsListPage />
          </RouteSuspense>
        ),
      },
      { path: "compliance-reviews/:reviewId", element: (
          <RouteSuspense>
            <AdminComplianceReviewDetailPage />
          </RouteSuspense>
        ),
      },
      { path: "pharmacies", element: (
          <RouteSuspense>
            <AdminPharmaciesPage />
          </RouteSuspense>
        ),
      },
      { path: "open-services", element: (
          <RouteSuspense>
            <AdminOpenServicesPage />
          </RouteSuspense>
        ),
      },
      { path: "photos", element: (
          <RouteSuspense>
            <AdminPhotosPage />
          </RouteSuspense>
        ),
      },
      { path: "users", element: (
          <RouteSuspense>
            <AdminUsersPage />
          </RouteSuspense>
        ),
      },
      { path: "audit", element: (
          <RouteSuspense>
            <AdminAuditPage />
          </RouteSuspense>
        ),
      },
      { path: "system", element: (
          <RouteSuspense>
            <AdminSystemPage />
          </RouteSuspense>
        ),
      },
      { path: "notifications", element: (
          <RouteSuspense>
            <AdminNotificationsPage />
          </RouteSuspense>
        ),
      },
      { path: "settings", element: (
          <RouteSuspense>
            <AdminSettingsPage />
          </RouteSuspense>
        ),
      },
      { path: "pharmacists/:id", element: (
          <RouteSuspense>
            <AdminPharmacistDetailPage />
          </RouteSuspense>
        ),
      },
      { path: "users/:id", element: (
          <RouteSuspense>
            <AdminUserDetailPage />
          </RouteSuspense>
        ),
      },
    ],
  },

  // Legal — public, no guard
  {
    path: "/terms",
    element: (
      <RouteSuspense>
        <TermsPage />
      </RouteSuspense>
    ),
  },

  // System
  {
    path: "/maintenance",
    element: (
      <RouteSuspense>
        <MaintenancePage />
      </RouteSuspense>
    ),
  },
  {
    path: "*",
    element: (
      <RouteSuspense>
        <NotFoundPage />
      </RouteSuspense>
    ),
  },
    ],
  },
];

export const router = createBrowserRouter(routes);

/** Memory router export — handy for tests/storybook. */
export function buildMemoryRouter(initialEntries?: string[]) {
  return createMemoryRouter(routes, { initialEntries });
}
