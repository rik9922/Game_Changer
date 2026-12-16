import type { RetentionMode } from '@camera-intel/api-contracts';
import { Link, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { CalibrationPanel } from '../calibration/CalibrationPanel.js';
import { CameraCapturePanel } from '../camera/CameraCapturePanel.js';
import { CollaborationPanel } from '../collaboration/CollaborationPanel.js';
import {
  Button,
  EmptyState,
  ErrorAlert,
  Modal,
  PageHeader,
  StatusPill,
  Tabs
} from '../components/ui/index.js';
import { DatasetsCurationPanel } from '../datasets/DatasetsCurationPanel.js';
import { DeploymentsLineagePanel } from '../deployments/DeploymentsLineagePanel.js';
import { DevicePairingPanel } from '../devices/DevicePairingPanel.js';
import { LocalNodeOpsPage } from '../governance/LocalNodeOpsPage.js';
import { JobsQueuePanel } from '../jobs/JobsQueuePanel.js';
import { partitionAssetsByVerification } from '../jobs/batchAnalysisHelpers.js';
import { MediaLibraryPanel } from '../media/MediaLibraryPanel.js';
import { CreateWorkspacePage } from '../public/CreateWorkspacePage.js';
import { SignInPage } from '../public/SignInPage.js';
import { QualityRestorationPanel } from '../quality/QualityRestorationPanel.js';
import { ReviewExportPanel } from '../reviews/ReviewExportPanel.js';
import { TaskPacksPanel } from '../task-packs/TaskPacksPanel.js';
import { ModelStudioPanel } from '../training/ModelStudioPanel.js';
import { getStudioErrorMessage, useStudio } from './StudioContext.js';
export { HelpDiagnosticsPage } from '../governance/HelpDiagnosticsPage.js';
export { LocalNodeOpsPage } from '../governance/LocalNodeOpsPage.js';
export { NotificationsCenterPage } from '../governance/NotificationsCenterPage.js';
export { OfflineSyncCenterPage } from '../governance/OfflineSyncCenterPage.js';
export { ReportsExportPage } from '../governance/ReportsExportPage.js';
export { SecurityAuditPage } from '../governance/SecurityAuditPage.js';
export { WorkspaceTeamPage } from '../governance/WorkspaceTeamPage.js';
export { AssetDetailPage } from '../media/AssetDetailPage.js';
export { ResultLineagePage } from '../reviews/ResultLineagePage.js';
export { ProjectDetailPage } from './ProjectDetailPage.js';
export { ProjectsPage } from './ProjectsPage.js';
export { WorkspaceOverviewPage as OverviewPage } from './WorkspaceOverviewPage.js';

export function AuthOrSetupGate() {
  const { setupStatus } = useStudio();
  return setupStatus?.needs_setup ? <CreateWorkspacePage /> : <SignInPage />;
}

export function CaptureDevicesPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    assets,
    refreshAssets
  } = useStudio();

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select or create a workspace on Overview before capturing media."
      />
    );
  }

  const p15Readiness = partitionAssetsByVerification(assets);

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Live capture studio"
        subtitle={
          selectedProject
            ? `Project: ${selectedProject.name} · Secondary still/clip capture & offline upload studio`
            : 'Select a project to ingest captured media into evidence'
        }
        badges={
          <>
            <StatusPill tone={selectedProject ? 'success' : 'warning'}>
              {selectedProject ? 'PROJECT READY' : 'SELECT PROJECT'}
            </StatusPill>
            {selectedProject && (
              <StatusPill tone="info">
                P15 Verified: {p15Readiness.verified.length}/{p15Readiness.totalCount}
              </StatusPill>
            )}
          </>
        }
        actions={
          <>
            <Link to="/live" className="cip-btn cip-btn-primary cip-btn-md">
              Continuous Live Analysis →
            </Link>
            {selectedProjectId && (
              <Link
                to="/projects/$projectId/analyze"
                params={{ projectId: selectedProjectId }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Batch Inspection Studio
              </Link>
            )}
            <Link to="/devices" className="cip-btn cip-btn-secondary cip-btn-md">
              Device pairing →
            </Link>
          </>
        }
      />

      {selectedProjectId && selectedWorkspace?.role !== 'viewer' ? (
        <CameraCapturePanel
          projectId={selectedProjectId}
          onAssetSaved={() => void refreshAssets(selectedProjectId)}
        />
      ) : (
        <EmptyState
          title={
            selectedWorkspace?.role === 'viewer' ? 'Read-only role' : 'No active project selected'
          }
          description={
            selectedWorkspace?.role === 'viewer'
              ? 'Viewers have read-only access and cannot initiate camera captures.'
              : 'Select or create a project in Projects to save captures directly to evidence.'
          }
        />
      )}
    </div>
  );
}

export function DevicesPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    refreshAssets,
    bumpJobsRefresh
  } = useStudio();

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select or create a workspace on Overview first."
      />
    );
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Device pairing"
        subtitle="Connect a mobile camera or transfer device over your trusted local network."
        actions={
          <Link to="/capture" className="cip-btn cip-btn-secondary cip-btn-md">
            Live capture studio →
          </Link>
        }
      />

      <DevicePairingPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        canManageDevices={selectedWorkspace?.role !== 'viewer'}
        onTransferCompleted={() => void refreshAssets(selectedProjectId)}
        onJobEvent={bumpJobsRefresh}
      />
    </div>
  );
}

export function MediaQualityPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    assets,
    mediaRefreshSignal,
    refreshAssets,
    uploadAssetAction
  } = useStudio();

  const [activeTab, setActiveTab] = useState<'library' | 'quality'>('library');
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('standard');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No project selected"
        description="Select a project from Projects to browse or ingest media."
      />
    );
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setUploadMsg(null);
    setUploadErr(null);
    try {
      await uploadAssetAction(selectedFile, retentionMode);
      setUploadMsg(`Uploaded ${selectedFile.name} with retention '${retentionMode}'.`);
      setSelectedFile(null);
      setImportOpen(false);
    } catch (err) {
      setUploadErr(getStudioErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Media library"
        subtitle={`Browse immutable originals, versioned derivatives and verification state for ${selectedProject?.name ?? 'project'}.`}
        actions={
          selectedWorkspace.role !== 'viewer' ? (
            <Button variant="primary" size="md" onClick={() => setImportOpen(true)}>
              Import media
            </Button>
          ) : undefined
        }
      />

      {uploadMsg && <div className="alert success">{uploadMsg}</div>}

      <div className="card" style={{ padding: '8px 16px' }}>
        <Tabs
          activeId={activeTab}
          onChange={(id) => setActiveTab(id as 'library' | 'quality')}
          ariaLabel="Media studio views"
          items={[
            { id: 'library', label: 'Media library', count: assets.length },
            { id: 'quality', label: 'Quality & restoration' }
          ]}
        />
      </div>

      {activeTab === 'library' ? (
        <MediaLibraryPanel
          projectId={selectedProjectId}
          userRole={selectedWorkspace.role}
          refreshSignal={mediaRefreshSignal}
          onAssetsChanged={() => void refreshAssets(selectedProjectId)}
        />
      ) : (
        <QualityRestorationPanel
          workspaceId={selectedWorkspaceId}
          projectId={selectedProjectId}
          userRole={selectedWorkspace.role}
          assets={assets}
          onDerivativesChanged={() => void refreshAssets(selectedProjectId)}
        />
      )}

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import media evidence"
        subtitle="Uploads enter structural quarantine before verification unlocks viewing and analysis."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="media-import-modal-form"
              variant="primary"
              size="md"
              disabled={uploading || !selectedFile}
            >
              {uploading ? 'Uploading...' : 'Upload Evidence'}
            </Button>
          </>
        }
      >
        <form id="media-import-modal-form" className="form" onSubmit={(e) => void handleUpload(e)}>
          <label htmlFor="media-import-file">
            Media file (JPEG, PNG, WebP, MP4, WebM, MOV)
            <input
              id="media-import-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label htmlFor="evidence-retention-mode">
            Retention policy
            <select
              id="evidence-retention-mode"
              value={retentionMode}
              onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
            >
              <option value="standard">standard</option>
              <option value="training_enabled">training_enabled</option>
              <option value="ephemeral">ephemeral</option>
            </select>
          </label>
          {uploadErr && <ErrorAlert message={uploadErr} />}
        </form>
      </Modal>
    </div>
  );
}

export function AssetQualityPage() {
  const { projectId, assetId } = useParams({ strict: false }) as {
    projectId?: string;
    assetId?: string;
  };
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets, refreshAssets } =
    useStudio();

  const resolvedProjectId = projectId ?? selectedProjectId;
  if (!selectedWorkspaceId || !selectedWorkspace || !resolvedProjectId) {
    return (
      <EmptyState
        title="No active project selected"
        description="Select a project before opening Quality & restoration."
      />
    );
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Quality & restoration"
        subtitle="Review the verified source, diagnose image quality metrics and create controlled versioned derivatives."
        actions={
          assetId ? (
            <Link
              to="/projects/$projectId/media/$assetId"
              params={{ projectId: resolvedProjectId, assetId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Asset detail
            </Link>
          ) : (
            <Link
              to="/projects/$projectId/media"
              params={{ projectId: resolvedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Media library
            </Link>
          )
        }
      />

      <QualityRestorationPanel
        workspaceId={selectedWorkspaceId}
        projectId={resolvedProjectId}
        initialAssetId={assetId}
        userRole={selectedWorkspace.role}
        assets={assets}
        onDerivativesChanged={() => void refreshAssets(resolvedProjectId)}
      />
    </div>
  );
}

export function TaskPacksPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, refreshTaskPacks } =
    useStudio();
  const [registerModalOpen, setRegisterModalOpen] = useState(false);

  if (!selectedWorkspaceId) {
    return (
      <EmptyState
        title="No workspace selected"
        description="Select a workspace before browsing the Task Pack catalogue."
      />
    );
  }

  const canManage = selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin';

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Task Pack catalogue"
        subtitle="Specialist workflows define inputs, quality gates, processing and qualified outputs."
        actions={
          <>
            {selectedProjectId && (
              <Link
                to="/projects/$projectId/analyze"
                params={{ projectId: selectedProjectId }}
                className="cip-btn cip-btn-secondary cip-btn-md"
              >
                Inspection studio →
              </Link>
            )}
            {canManage && (
              <Button variant="primary" size="md" onClick={() => setRegisterModalOpen(true)}>
                Register manifest
              </Button>
            )}
          </>
        }
      />

      <TaskPacksPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId ?? undefined}
        canManage={canManage}
        onPacksChanged={() => void refreshTaskPacks()}
        registerModalOpen={registerModalOpen}
        onCloseRegisterModal={() => setRegisterModalOpen(false)}
      />
    </div>
  );
}

export function AnalyzeJobsPage() {
  const {
    selectedWorkspaceId,
    selectedWorkspace,
    selectedProjectId,
    selectedProject,
    assets,
    jobsRefreshSignal,
    taskPacks,
    refreshAssets,
    uploadAssetAction
  } = useStudio();
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('standard');
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Inspection studio."
      />
    );
  }

  async function handleBatchImport(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setUploadErr(null);
    setUploadMsg(null);
    try {
      await uploadAssetAction(selectedFile, retentionMode);
      setUploadMsg(`Imported ${selectedFile.name} into P15 quarantine verification.`);
      setSelectedFile(null);
      setImportOpen(false);
    } catch (err) {
      setUploadErr(getStudioErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace?.name ?? 'WORKSPACE'}
        title="Inspection studio"
        subtitle={
          selectedProject
            ? `Project: ${selectedProject.name} · Secondary batch image & video analysis on shared Task Pack contracts`
            : 'Run visual Task Packs against verified project media'
        }
        badges={<StatusPill tone="info">SECONDARY WORKFLOW · BATCH IMAGE &amp; VIDEO</StatusPill>}
        actions={
          <>
            <Link to="/live" className="cip-btn cip-btn-primary cip-btn-md">
              Live Analysis →
            </Link>
            {selectedWorkspace?.role !== 'viewer' && (
              <Button variant="secondary" size="md" onClick={() => setImportOpen(true)}>
                Import Media
              </Button>
            )}
            <Link
              to="/projects/$projectId/task-packs"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Task Pack catalogue
            </Link>
            <Link
              to="/projects/$projectId/calibrate"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Calibration manager →
            </Link>
          </>
        }
      />

      {uploadMsg && <div className="alert success">{uploadMsg}</div>}

      <JobsQueuePanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        assets={assets}
        canSubmitJobs={selectedWorkspace?.role !== 'viewer'}
        refreshSignal={jobsRefreshSignal}
        taskPacks={taskPacks}
        onAssetsChanged={() => void refreshAssets(selectedProjectId)}
      />

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import media for batch inspection"
        subtitle="Uploaded images and videos enter structural quarantine before Task Pack analysis."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="batch-media-import-form"
              variant="primary"
              size="md"
              disabled={uploading || !selectedFile}
            >
              {uploading ? 'Uploading...' : 'Upload Evidence'}
            </Button>
          </>
        }
      >
        <form
          id="batch-media-import-form"
          className="form"
          onSubmit={(e) => void handleBatchImport(e)}
        >
          <label htmlFor="batch-import-file">
            Media file (JPEG, PNG, WebP, MP4, WebM, MOV)
            <input
              id="batch-import-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label htmlFor="batch-retention-mode">
            Retention policy
            <select
              id="batch-retention-mode"
              value={retentionMode}
              onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
            >
              <option value="standard">standard</option>
              <option value="training_enabled">training_enabled</option>
              <option value="ephemeral">ephemeral</option>
            </select>
          </label>
          {uploadErr && <ErrorAlert message={uploadErr} />}
        </form>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import media for batch inspection"
        subtitle="Uploaded images and videos enter structural quarantine before Task Pack analysis."
        footer={
          <>
            <Button variant="secondary" size="md" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="batch-media-import-form"
              variant="primary"
              size="md"
              disabled={uploading || !selectedFile}
            >
              {uploading ? 'Uploading...' : 'Upload Evidence'}
            </Button>
          </>
        }
      >
        <form
          id="batch-media-import-form"
          className="form"
          onSubmit={(e) => void handleBatchImport(e)}
        >
          <label htmlFor="batch-import-file">
            Media file (JPEG, PNG, WebP, MP4, WebM, MOV)
            <input
              id="batch-import-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
            />
          </label>
          <label htmlFor="batch-retention-mode">
            Retention policy
            <select
              id="batch-retention-mode"
              value={retentionMode}
              onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
            >
              <option value="standard">standard</option>
              <option value="training_enabled">training_enabled</option>
              <option value="ephemeral">ephemeral</option>
            </select>
          </label>
          {uploadErr && <ErrorAlert message={uploadErr} />}
        </form>
      </Modal>
    </div>
  );
}

export function CalibrateMeasurePage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets } = useStudio();
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <section className="card">
        <h2>Calibration &amp; Measurement</h2>
        <p className="muted">Select a project first.</p>
      </section>
    );
  }
  return (
    <CalibrationPanel
      workspaceId={selectedWorkspaceId}
      projectId={selectedProjectId}
      assets={assets}
      canManage={selectedWorkspace?.role !== 'viewer'}
    />
  );
}

export function ReviewResultsPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets } = useStudio();
  const routeParams = useParams({ strict: false }) as { resultId?: string };
  if (!selectedWorkspaceId || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening the Review queue."
      />
    );
  }
  return (
    <div className="cip-page-stack">
      <ReviewExportPanel
        assets={assets}
        workspaceName={selectedWorkspace?.name}
        projectId={selectedProjectId}
        initialResultId={routeParams.resultId}
        canAnnotate={selectedWorkspace?.role !== 'viewer'}
        canApprove={selectedWorkspace?.role === 'owner' || selectedWorkspace?.role === 'admin'}
      />
      <CollaborationPanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        canEdit={selectedWorkspace?.role !== 'viewer'}
      />
    </div>
  );
}

export function DatasetsPage() {
  const { selectedWorkspace, selectedProjectId, selectedProject, assets } = useStudio();
  if (!selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Dataset studio."
      />
    );
  }
  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Dataset studio"
        subtitle={
          selectedProject
            ? `Project: ${selectedProject.name} · Traceable, versioned snapshots and leakage checks`
            : 'Create traceable, versioned datasets from authorised verified media'
        }
        actions={
          <Link
            to="/projects/$projectId/annotate"
            params={{ projectId: selectedProjectId }}
            className="cip-btn cip-btn-primary cip-btn-md"
          >
            Annotation studio →
          </Link>
        }
      />

      <DatasetsCurationPanel
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        assets={assets}
        view="datasets"
      />
    </div>
  );
}

export function AnnotationStudioPage() {
  const { selectedWorkspace, selectedProjectId, selectedProject, assets } = useStudio();
  const routeParams = useParams({ strict: false }) as { projectId?: string; datasetId?: string };
  const resolvedProjectId = routeParams.projectId ?? selectedProjectId;

  if (!selectedWorkspace || !resolvedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Annotation studio."
      />
    );
  }

  return (
    <div className="cip-page-stack" data-testid="annotation-studio-page">
      <PageHeader
        context={selectedWorkspace.name}
        title="Annotation studio"
        subtitle={`Annotate verified originals in ${selectedProject?.name ?? resolvedProjectId} before publishing dataset snapshots.`}
        badges={
          routeParams.datasetId ? (
            <StatusPill tone="info">DATASET {routeParams.datasetId.slice(0, 12)}</StatusPill>
          ) : undefined
        }
        actions={
          <Link
            to="/projects/$projectId/datasets"
            params={{ projectId: resolvedProjectId }}
            className="cip-btn cip-btn-secondary cip-btn-md"
          >
            ← Dataset studio
          </Link>
        }
      />

      <DatasetsCurationPanel
        projectId={resolvedProjectId}
        userRole={selectedWorkspace.role}
        assets={assets}
        initialDatasetId={routeParams.datasetId}
        view="annotation"
      />
    </div>
  );
}

export function TrainingExperimentPage() {
  const { selectedWorkspace, selectedProjectId, selectedProject } = useStudio();
  if (!selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Training experiment."
      />
    );
  }
  return (
    <div className="cip-page-stack" data-testid="training-experiment-page">
      <PageHeader
        context={selectedWorkspace.name}
        title="Training experiment"
        subtitle={`Local CPU compute training and holdout evaluation for ${selectedProject?.name ?? 'project'}.`}
        actions={
          <div className="row">
            <Link
              to="/projects/$projectId/models"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Model registry →
            </Link>
            <Link
              to="/projects/$projectId/deployments"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Model deployment →
            </Link>
          </div>
        }
      />

      <ModelStudioPanel
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        view="training"
      />
    </div>
  );
}

export function ModelsDeploymentsPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets, taskPacks } =
    useStudio();
  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Model registry."
      />
    );
  }
  return (
    <div className="cip-page-stack">
      <PageHeader
        context={selectedWorkspace.name}
        title="Model registry"
        subtitle="Versioned model weights, holdout evaluation evidence, Ed25519 signatures and approvals."
        actions={
          <div className="row">
            <Link
              to="/projects/$projectId/training"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Training experiment
            </Link>
            <Link
              to="/projects/$projectId/deployments"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-primary cip-btn-md"
            >
              Model deployment →
            </Link>
          </div>
        }
      />

      <ModelStudioPanel
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        view="registry"
      />
      <DeploymentsLineagePanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        assets={assets}
        taskPacks={taskPacks}
        view="governance"
      />
    </div>
  );
}

export function ModelDeploymentPage() {
  const { selectedWorkspaceId, selectedWorkspace, selectedProjectId, assets, taskPacks } =
    useStudio();
  if (!selectedWorkspaceId || !selectedWorkspace || !selectedProjectId) {
    return (
      <EmptyState
        title="No active project"
        description="Select a project before opening Model deployment."
      />
    );
  }
  return (
    <div className="cip-page-stack" data-testid="model-deployment-page">
      <PageHeader
        context={selectedWorkspace.name}
        title="Model deployment"
        subtitle="Control approved model-to-Task-Pack bindings, local inference and rollback."
        actions={
          <div className="row">
            <Link
              to="/projects/$projectId/models"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              ← Model registry
            </Link>
            <Link
              to="/projects/$projectId/training"
              params={{ projectId: selectedProjectId }}
              className="cip-btn cip-btn-secondary cip-btn-md"
            >
              Training experiment
            </Link>
          </div>
        }
      />

      <DeploymentsLineagePanel
        workspaceId={selectedWorkspaceId}
        projectId={selectedProjectId}
        userRole={selectedWorkspace.role}
        assets={assets}
        taskPacks={taskPacks}
        view="deployment"
      />
    </div>
  );
}

export function AdminDiagnosticsPage() {
  return <LocalNodeOpsPage includeSubNav={true} />;
}
