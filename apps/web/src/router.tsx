import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState
} from '@tanstack/react-router';
import { BrandLockup, LoadingState } from './components/ui/index.js';
import { MobileCompanionView, PAIRED_DEVICE_STORAGE_KEY } from './devices/MobileCompanionView.js';
import { CreateWorkspacePage } from './public/CreateWorkspacePage.js';
import { FirstRunSetupPage } from './public/FirstRunSetupPage.js';
import { PublicLandingPage } from './public/PublicLandingPage.js';
import { SignInPage } from './public/SignInPage.js';
import { useStudio } from './studio/StudioContext.js';
import {
  AdminDiagnosticsPage,
  AnalyzeJobsPage,
  AnnotationStudioPage,
  AssetDetailPage,
  AssetQualityPage,
  CalibrateMeasurePage,
  CaptureDevicesPage,
  DatasetsPage,
  DevicesPage,
  LocalNodeOpsPage,
  MediaQualityPage,
  ModelDeploymentPage,
  ModelsDeploymentsPage,
  OverviewPage,
  ProjectDetailPage,
  ProjectsPage,
  ReportsExportPage,
  ResultLineagePage,
  ReviewResultsPage,
  SecurityAuditPage,
  TaskPacksPage,
  TrainingExperimentPage,
  WorkspaceTeamPage
} from './studio/StudioPages.js';
import { StudioShell } from './studio/StudioShell.js';

function RootComponent() {
  const { user, authLoading, setupStatus } = useStudio();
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
        onSignInOperator={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/login');
            window.location.href = '/login';
          }
        }}
      />
    );
  }

  if (authLoading) {
    return (
      <div className="cip-public-page" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="stack" style={{ alignItems: 'center' }}>
          <BrandLockup size={34} />
          <LoadingState message="Checking local session and node status..." />
        </div>
      </div>
    );
  }

  if (pathname === '/landing') {
    return <PublicLandingPage />;
  }

  if (pathname === '/create-workspace') {
    return <CreateWorkspacePage />;
  }

  if (!user) {
    if (pathname === '/login') {
      return <SignInPage />;
    }
    if (pathname === '/setup') {
      return setupStatus?.needs_setup ? <CreateWorkspacePage /> : <SignInPage />;
    }
    if (pathname === '/') {
      return <PublicLandingPage />;
    }
    return <SignInPage />;
  }

  if (pathname === '/setup') {
    return <FirstRunSetupPage />;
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

const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/landing',
  component: PublicLandingPage
});

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/overview',
  component: OverviewPage
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: FirstRunSetupPage
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: OverviewPage
});

const createWorkspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/create-workspace',
  component: CreateWorkspacePage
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

const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/devices',
  component: DevicesPage
});

const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects',
  component: ProjectsPage
});

const projectDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  component: ProjectDetailPage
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

const projectAssetDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/media/$assetId',
  component: AssetDetailPage
});

const projectAssetQualityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/media/$assetId/quality',
  component: AssetQualityPage
});

const projectQualityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/quality',
  component: AssetQualityPage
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
  component: ResultLineagePage
});

const projectDatasetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/datasets',
  component: DatasetsPage
});

const projectDatasetAnnotateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/datasets/$datasetId/annotate',
  component: AnnotationStudioPage
});

const projectAnnotateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/annotate',
  component: AnnotationStudioPage
});

const projectTrainingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/training',
  component: TrainingExperimentPage
});

const projectModelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/models',
  component: ModelsDeploymentsPage
});

const projectDeploymentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/deployments',
  component: ModelDeploymentPage
});

const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reports',
  component: ReportsExportPage
});

const projectReportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/reports',
  component: ReportsExportPage
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: WorkspaceTeamPage
});

const settingsTeamRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings/team',
  component: WorkspaceTeamPage
});

const settingsSecurityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings/security',
  component: SecurityAuditPage
});

const settingsNodeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings/node',
  component: LocalNodeOpsPage
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  landingRoute,
  overviewRoute,
  setupRoute,
  loginRoute,
  createWorkspaceRoute,
  pairRoute,
  captureRoute,
  devicesRoute,
  projectsRoute,
  projectDetailRoute,
  adminRoute,
  projectMediaRoute,
  projectAssetDetailRoute,
  projectAssetQualityRoute,
  projectQualityRoute,
  projectTaskPacksRoute,
  projectAnalyzeRoute,
  projectCalibrateRoute,
  projectReviewRoute,
  projectResultRoute,
  projectDatasetsRoute,
  projectDatasetAnnotateRoute,
  projectAnnotateRoute,
  projectTrainingRoute,
  projectModelsRoute,
  projectDeploymentsRoute,
  reportsRoute,
  projectReportsRoute,
  settingsRoute,
  settingsTeamRoute,
  settingsSecurityRoute,
  settingsNodeRoute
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
