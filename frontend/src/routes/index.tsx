import { lazy, Suspense } from "react";
import {
  Navigate,
  Outlet,
  createBrowserRouter,
  createMemoryRouter,
  type RouteObject,
} from "react-router-dom";
import { SessionExpiredDialog } from "@/components/feedback/session-expired-dialog";

import type * as PatientPagesModule from "@/pages/patient/pages";
import type * as PharmacistPagesModule from "@/pages/pharmacist/pages";
import type * as AdminPagesModule from "@/pages/admin/pages";

import { PublicRoute, RoleRoute } from "@/routes/guards";
import { PharmacistStatusGate } from "@/routes/guards/status-gate";
import {
  AdminLayout,
  BlankLayout,
  PatientLayout,
  PharmacistLayout,
  PublicLayout,
} from "@/layouts";
import { RouteError } from "@/components/feedback/route-error";
import { LoadingState } from "@/components/ui/spinner";

/**
 * Route tree (F1.6 + F1.11 + F2.12 + F5.10 code-splitting).
 *
 * Layouts and guards load eagerly (they're needed for the shell to render and
 * are small). Feature pages are React.lazy() per area, so each role's screens
 * land in their own chunk and the initial bundle stays lean. A Suspense
 * boundary (RouteSuspense) shows a spinner while a chunk loads.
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

// Admin — standalone pages with their own files
const AdminDashboardPage = lazy(() =>
  import("@/pages/admin/dashboard").then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminOperationsPage = lazy(() =>
  import("@/pages/admin/operations").then((m) => ({ default: m.AdminOperationsPage })),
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
function AdminPage({
  pick,
}: {
  pick: (m: typeof AdminPagesModule) => React.ComponentType;
}) {
  const C = lazy(() => import("@/pages/admin/pages").then((m) => ({ default: pick(m) })));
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
        <PatientLayout />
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
      { path: "profile", element: <PatientPage pick={(m) => m.PatientProfilePage} /> },
    ],
  },

  // Pharmacist area (status-gated)
  {
    path: "/pharmacist",
    element: (
      <RoleRoute allow="pharmacist">
        <PharmacistLayout />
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
        <AdminLayout />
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
      { path: "approvals", element: <AdminPage pick={(m) => m.AdminApprovalsPage} /> },
      { path: "operations", element: (
          <RouteSuspense>
            <AdminOperationsPage />
          </RouteSuspense>
        ),
      },
      { path: "operations/:requestId", element: <AdminPage pick={(m) => m.AdminOperationsRequestDetailPage} /> },
      { path: "manual-reviews", element: <AdminPage pick={(m) => m.AdminManualReviewsListPage} /> },
      { path: "manual-reviews/:reviewId", element: <AdminPage pick={(m) => m.AdminManualReviewDetailPage} /> },
      { path: "compliance-reviews", element: <AdminPage pick={(m) => m.AdminComplianceReviewsListPage} /> },
      { path: "compliance-reviews/:reviewId", element: <AdminPage pick={(m) => m.AdminComplianceReviewDetailPage} /> },
      { path: "pharmacies", element: <AdminPage pick={(m) => m.AdminPharmaciesPage} /> },
      { path: "photos", element: <AdminPage pick={(m) => m.AdminPhotosPage} /> },
      { path: "users", element: <AdminPage pick={(m) => m.AdminUsersPage} /> },
      { path: "audit", element: <AdminPage pick={(m) => m.AdminAuditPage} /> },
      { path: "system", element: <AdminPage pick={(m) => m.AdminSystemPage} /> },
      { path: "notifications", element: <AdminPage pick={(m) => m.AdminNotificationsPage} /> },
      { path: "settings", element: <AdminPage pick={(m) => m.AdminSettingsPage} /> },
      { path: "pharmacists/:id", element: <AdminPage pick={(m) => m.AdminPharmacistDetailPage} /> },
      { path: "users/:id", element: <AdminPage pick={(m) => m.AdminUserDetailPage} /> },
    ],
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
