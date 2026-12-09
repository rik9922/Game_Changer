import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState
} from '@tanstack/react-router';
import { MobileCompanionView, PAIRED_DEVICE_STORAGE_KEY } from './devices/MobileCompanionView.js';
import { useStudio } from './studio/StudioContext.js';
import {
  AdminDiagnosticsPage,
  AnalyzeJobsPage,
  AuthOrSetupGate,
  CalibrateMeasurePage,
  CaptureDevicesPage,
  DatasetsPage,
  MediaQualityPage,
  ModelsDeploymentsPage,
  OverviewPage,
  ReviewResultsPage,
  TaskPacksPage
} from './studio/StudioPages.js';
import { StudioShell } from './studio/StudioShell.js';

function RootComponent() {
  const { user, authLoading } = useStudio();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });

  const pairToken =
    typeof window !== 'undefined' ? new URLSearchParams(searchStr).get('pair') : null;
  const hasPairParam =
    typeof window !== 'undefined' &&
    Boolean(pairToken || window.sessionStorage.getItem(PAIRED_DEVICE_STORAGE_KEY));

  if (pathname === '/pair' || hasPairParam) {
    return (
      <MobileCompanionView
        initialPairingToken={pairToken}
        onExitCompanion={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/');
            window.location.href = '/';
          }
        }}
      />
    );
  }

  if (authLoading || !user) {
    return <AuthOrSetupGate />;
  }

  return (
    <StudioShell>
      <Outlet />
    </StudioShell>
  );
}

const rootRoute = createRootRoute({
  component: RootComponent,
  notFoundComponent: OverviewPage
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: OverviewPage
});

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/overview',
  component: OverviewPage
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: OverviewPage
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: OverviewPage
});

const pairRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pair',
  component: OverviewPage
});

const captureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/capture',
  component: CaptureDevicesPage
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  component: AdminDiagnosticsPage
});

const projectMediaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/media',
  component: MediaQualityPage
});

const projectTaskPacksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/task-packs',
  component: TaskPacksPage
});

const projectAnalyzeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/analyze',
  component: AnalyzeJobsPage
});

const projectCalibrateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/calibrate',
  component: CalibrateMeasurePage
});

const projectReviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/review',
  component: ReviewResultsPage
});

const projectResultRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/results/$resultId',
  component: ReviewResultsPage
});

const projectDatasetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/datasets',
  component: DatasetsPage
});

const projectModelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/models',
  component: ModelsDeploymentsPage
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  overviewRoute,
  setupRoute,
  loginRoute,
  pairRoute,
  captureRoute,
  adminRoute,
  projectMediaRoute,
  projectTaskPacksRoute,
  projectAnalyzeRoute,
  projectCalibrateRoute,
  projectReviewRoute,
  projectResultRoute,
  projectDatasetsRoute,
  projectModelsRoute
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent'
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
