import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  useRouterState
} from '@tanstack/react-router';
import {
  AdminAuditSecurityPage,
  AdminDiagnosticsConsolePage,
  AdminJobsDevicesPage,
  AdminLiveSessionsPage,
  AdminOverviewPage,
  AdminUsersWorkspacesPage
} from './admin/AdminConsolePages.js';
import { BrandLockup, LoadingState } from './components/ui/index.js';
import { MobileCompanionView, PAIRED_DEVICE_STORAGE_KEY } from './devices/MobileCompanionView.js';
import { LiveAnalysisShellPage } from './live/LiveAnalysisShellPage.js';
import {
  LiveSessionDetailPage,
  LiveSessionSummaryPage,
  LiveSessionsHistoryPage,
  LiveSetupPreflightPage,
  LiveWorkspacePage
} from './live/LiveAnalysisStudioPage.js';
import { CreateWorkspacePage } from './public/CreateWorkspacePage.js';
import { FirstRunSetupPage } from './public/FirstRunSetupPage.js';
import { PublicLandingPage } from './public/PublicLandingPage.js';
import {
  AboutPage,
  ContactPage,
  DocsArticlePage,
  DocsHomePage,
  IndustriesDirectoryPage,
  IndustryDetailPage,
  LegalDocumentPage,
  LicensingPage,
  PlatformOverviewPage,
  ProductFeaturePage,
  PublicNotFoundPage,
  PublicStatusPage,
  PublicTaskPackDetailPage,
  PublicTaskPacksPage,
  SecurityOverviewPage
} from './public/PublicPages.js';
import { SignInPage } from './public/SignInPage.js';
import { isPrivateAppPath, isPublicMarketingPath, useDocumentSeo } from './public/seo.js';
import { useStudio } from './studio/StudioContext.js';
import {
  AnalyzeJobsPage,
  AnnotationStudioPage,
  AssetDetailPage,
  AssetQualityPage,
  CalibrateMeasurePage,
  CaptureDevicesPage,
  DatasetsPage,
  DevicesPage,
  HelpDiagnosticsPage,
  LocalNodeOpsPage,
  MediaQualityPage,
  ModelDeploymentPage,
  ModelsDeploymentsPage,
  NotificationsCenterPage,
  OfflineSyncCenterPage,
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

  useDocumentSeo(pathname, Boolean(user));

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

  if (isPublicMarketingPath(pathname)) {
    return <Outlet />;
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
    if (isPrivateAppPath(pathname)) {
      return <SignInPage />;
    }
    return <PublicNotFoundPage />;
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
  notFoundComponent: PublicNotFoundPage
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

const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live',
  component: LiveAnalysisShellPage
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
  component: AdminOverviewPage
});

const adminLiveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/live',
  component: AdminLiveSessionsPage
});

const adminUsersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/users',
  component: AdminUsersWorkspacesPage
});

const adminWorkspacesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/workspaces',
  component: AdminUsersWorkspacesPage
});

const adminJobsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/jobs',
  component: AdminJobsDevicesPage
});

const adminDevicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/devices',
  component: AdminJobsDevicesPage
});

const adminAuditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/audit',
  component: AdminAuditSecurityPage
});

const adminSecurityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/security',
  component: AdminAuditSecurityPage
});

const adminDiagnosticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/diagnostics',
  component: AdminDiagnosticsConsolePage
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

const platformRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/platform',
  component: PlatformOverviewPage
});

const productFeatureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/product/$feature',
  component: ProductFeaturePage
});

const industriesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/industries',
  component: IndustriesDirectoryPage
});

const industryDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/industries/$slug',
  component: IndustryDetailPage
});

const publicTaskPacksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/task-packs',
  component: PublicTaskPacksPage
});

const publicTaskPackDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/task-packs/$packId',
  component: PublicTaskPackDetailPage
});

const docsHomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/docs',
  component: DocsHomePage
});

const docsArticleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/docs/$slug',
  component: DocsArticlePage
});

const securityOverviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/security',
  component: SecurityOverviewPage
});

const licensingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/licensing',
  component: LicensingPage
});

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: AboutPage
});

const contactRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/contact',
  component: ContactPage
});

const legalDocumentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/legal/$topic',
  component: LegalDocumentPage
});

const publicStatusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/status',
  component: PublicStatusPage
});

const liveSetupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/setup',
  component: LiveSetupPreflightPage
});

const liveSessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/session/$sessionId',
  component: LiveWorkspacePage
});

const liveSessionSummaryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/session/$sessionId/summary',
  component: LiveSessionSummaryPage
});

const liveSessionsHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/sessions',
  component: LiveSessionsHistoryPage
});

const liveSessionDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/live/sessions/$sessionId',
  component: LiveSessionDetailPage
});

const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  component: NotificationsCenterPage
});

const settingsSyncRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings/sync',
  component: OfflineSyncCenterPage
});

const helpDiagnosticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/help',
  component: HelpDiagnosticsPage
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  landingRoute,
  platformRoute,
  productFeatureRoute,
  industriesRoute,
  industryDetailRoute,
  publicTaskPacksRoute,
  publicTaskPackDetailRoute,
  docsHomeRoute,
  docsArticleRoute,
  securityOverviewRoute,
  licensingRoute,
  aboutRoute,
  contactRoute,
  legalDocumentRoute,
  publicStatusRoute,
  liveRoute,
  liveSetupRoute,
  liveSessionRoute,
  liveSessionSummaryRoute,
  liveSessionsHistoryRoute,
  liveSessionDetailRoute,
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
  adminLiveRoute,
  adminUsersRoute,
  adminWorkspacesRoute,
  adminJobsRoute,
  adminDevicesRoute,
  adminAuditRoute,
  adminSecurityRoute,
  adminDiagnosticsRoute,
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
  settingsNodeRoute,
  settingsSyncRoute,
  notificationsRoute,
  helpDiagnosticsRoute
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
