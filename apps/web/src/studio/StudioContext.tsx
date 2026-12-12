import type {
  AuthUser,
  BootstrapFirstOwnerRequest,
  HealthReadyResponse,
  MediaAsset,
  NodeSummaryResponse,
  Project,
  RetentionMode,
  SetupStatusResponse,
  TaskPackSummary,
  Workspace
} from '@camera-intel/api-contracts';
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState
} from 'react';
import { listPendingOps } from '../collaboration/offline-store.js';
import {
  ApiClientError,
  bootstrapFirstOwner,
  createProject,
  createWorkspace,
  fetchNodeHealth,
  getCurrentSession,
  getSetupStatus,
  listProjectAssets,
  listProjects,
  listTaskPacks,
  listWorkspaces,
  login,
  logout,
  uploadProjectFile
} from '../lib/api.js';

export function getStudioErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  return err instanceof Error ? err.message : 'Unexpected request failure';
}

export const studioQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false
    }
  }
});

interface StudioContextValue {
  readyState: HealthReadyResponse | null;
  nodeInfo: NodeSummaryResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  refreshHealth: () => Promise<void>;

  setupStatus: SetupStatusResponse | null;
  refreshSetupStatus: () => Promise<void>;
  user: AuthUser | null;
  authLoading: boolean;
  authError: string | null;
  loginUser: (email: string, password: string) => Promise<void>;
  bootstrapOwner: (input: BootstrapFirstOwnerRequest) => Promise<void>;
  logoutUser: () => Promise<void>;

  workspaces: Workspace[];
  workspacesLoading: boolean;
  workspacesError: string | null;
  selectedWorkspaceId: string | null;
  setSelectedWorkspaceId: (id: string | null) => void;
  selectedWorkspace: Workspace | null;
  createWorkspaceAction: (name: string) => Promise<Workspace>;

  projects: Project[];
  projectsLoading: boolean;
  projectsError: string | null;
  selectedProjectId: string | null;
  setSelectedProjectId: (id: string | null) => void;
  selectedProject: Project | null;
  createProjectAction: (name: string, description?: string | null) => Promise<Project>;

  assets: MediaAsset[];
  assetsLoading: boolean;
  assetsError: string | null;
  refreshAssets: (overrideProjectId?: string | null) => Promise<void>;
  uploadAssetAction: (file: File, retentionMode: RetentionMode) => Promise<void>;

  taskPacks: TaskPackSummary[];
  refreshTaskPacks: () => Promise<void>;

  mediaRefreshSignal: number;
  bumpMediaRefresh: () => void;
  jobsRefreshSignal: number;
  bumpJobsRefresh: () => void;

  browserOffline: boolean;
  offlinePendingCount: number;
}

const WORKSPACE_STORAGE_KEY = 'ci_selected_workspace_id';
const PROJECT_STORAGE_KEY = 'ci_selected_project_id';

function readStoredId(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const val = window.localStorage.getItem(key);
    return val && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

function writeStoredId(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restriction errors in sandboxed/private browsers
  }
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(() =>
    readStoredId(WORKSPACE_STORAGE_KEY)
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() =>
    readStoredId(PROJECT_STORAGE_KEY)
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [mediaRefreshSignal, setMediaRefreshSignal] = useState(0);
  const [jobsRefreshSignal, setJobsRefreshSignal] = useState(0);
  const [browserOffline, setBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [offlinePendingCount, setOfflinePendingCount] = useState(0);

  useEffect(() => {
    const onOnline = () => setBrowserOffline(false);
    const onOffline = () => setBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const healthQuery = useQuery({
    queryKey: ['studio', 'health'],
    queryFn: fetchNodeHealth
  });

  const setupStatusQuery = useQuery({
    queryKey: ['studio', 'setup-status'],
    queryFn: getSetupStatus
  });

  const sessionQuery = useQuery({
    queryKey: ['studio', 'session'],
    queryFn: getCurrentSession
  });

  const user = sessionQuery.data?.user ?? null;

  const workspacesQuery = useQuery({
    queryKey: ['studio', 'workspaces', user?.id ?? null],
    queryFn: listWorkspaces,
    enabled: Boolean(user)
  });

  const taskPacksQuery = useQuery({
    queryKey: ['studio', 'task-packs', user?.id ?? null],
    queryFn: listTaskPacks,
    enabled: Boolean(user)
  });

  const workspaces = workspacesQuery.data ?? [];

  useEffect(() => {
    if (sessionQuery.isPending) return;
    if (!user) {
      setSelectedWorkspaceId(null);
      return;
    }
    if (!workspacesQuery.data) return;
    setSelectedWorkspaceId((prev) => {
      if (prev && workspacesQuery.data.some((w) => w.id === prev)) return prev;
      const stored = readStoredId(WORKSPACE_STORAGE_KEY);
      if (stored && workspacesQuery.data.some((w) => w.id === stored)) return stored;
      return workspacesQuery.data[0]?.id ?? null;
    });
  }, [user, sessionQuery.isPending, workspacesQuery.data]);

  const projectsQuery = useQuery({
    queryKey: ['studio', 'projects', selectedWorkspaceId],
    queryFn: () => listProjects(selectedWorkspaceId!),
    enabled: Boolean(user && selectedWorkspaceId)
  });

  const projects = projectsQuery.data ?? [];

  useEffect(() => {
    if (sessionQuery.isPending) return;
    if (!selectedWorkspaceId) {
      setSelectedProjectId(null);
      return;
    }
    if (!projectsQuery.data) return;
    setSelectedProjectId((prev) => {
      if (prev && projectsQuery.data.some((p) => p.id === prev)) return prev;
      const stored = readStoredId(PROJECT_STORAGE_KEY);
      if (stored && projectsQuery.data.some((p) => p.id === stored)) return stored;
      return projectsQuery.data[0]?.id ?? null;
    });
  }, [sessionQuery.isPending, selectedWorkspaceId, projectsQuery.data]);

  useEffect(() => {
    if (!sessionQuery.isPending) {
      writeStoredId(WORKSPACE_STORAGE_KEY, selectedWorkspaceId);
    }
  }, [sessionQuery.isPending, selectedWorkspaceId]);

  useEffect(() => {
    if (!sessionQuery.isPending) {
      writeStoredId(PROJECT_STORAGE_KEY, selectedProjectId);
    }
  }, [sessionQuery.isPending, selectedProjectId]);

  const assetsQuery = useQuery({
    queryKey: ['studio', 'assets', selectedProjectId],
    queryFn: () => listProjectAssets(selectedProjectId!),
    enabled: Boolean(user && selectedProjectId)
  });

  useEffect(() => {
    if (!selectedWorkspaceId) {
      setOfflinePendingCount(0);
      return;
    }
    void listPendingOps(selectedWorkspaceId)
      .then((ops) => setOfflinePendingCount(ops.length))
      .catch(() => setOfflinePendingCount(0));
  }, [selectedWorkspaceId]);

  const refreshHealth = useCallback(async () => {
    await healthQuery.refetch();
  }, [healthQuery]);

  const refreshSetupStatus = useCallback(async () => {
    await setupStatusQuery.refetch();
  }, [setupStatusQuery]);

  const loginUser = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      try {
        const session = await login(email, password);
        qc.setQueryData(['studio', 'session'], session);
        await qc.invalidateQueries({ queryKey: ['studio'] });
      } catch (err) {
        const msg = getStudioErrorMessage(err);
        setAuthError(msg);
        throw err;
      }
    },
    [qc]
  );

  const bootstrapOwner = useCallback(
    async (input: BootstrapFirstOwnerRequest) => {
      setAuthError(null);
      try {
        const session = await bootstrapFirstOwner(input);
        qc.setQueryData(['studio', 'setup-status'], {
          needs_setup: false,
          node_env: setupStatusQuery.data?.node_env ?? 'development'
        });
        qc.setQueryData(['studio', 'session'], session);
        await qc.invalidateQueries({ queryKey: ['studio'] });
      } catch (err) {
        const msg = getStudioErrorMessage(err);
        setAuthError(msg);
        throw err;
      }
    },
    [qc, setupStatusQuery.data?.node_env]
  );

  const logoutUser = useCallback(async () => {
    setAuthError(null);
    await logout();
    qc.setQueryData(['studio', 'session'], null);
    writeStoredId(WORKSPACE_STORAGE_KEY, null);
    writeStoredId(PROJECT_STORAGE_KEY, null);
    setSelectedWorkspaceId(null);
    setSelectedProjectId(null);
    await qc.invalidateQueries({ queryKey: ['studio', 'workspaces'] });
  }, [qc]);

  const createWorkspaceAction = useCallback(
    async (name: string) => {
      const created = await createWorkspace(name);
      await qc.invalidateQueries({ queryKey: ['studio', 'workspaces'] });
      setSelectedWorkspaceId(created.id);
      return created;
    },
    [qc]
  );

  const createProjectAction = useCallback(
    async (name: string, description?: string | null) => {
      if (!selectedWorkspaceId) {
        throw new Error('Select a workspace first');
      }
      const created = await createProject(selectedWorkspaceId, name, description ?? null);
      await qc.invalidateQueries({ queryKey: ['studio', 'projects', selectedWorkspaceId] });
      setSelectedProjectId(created.id);
      return created;
    },
    [qc, selectedWorkspaceId]
  );

  const refreshAssets = useCallback(
    async (overrideProjectId?: string | null) => {
      const targetId = overrideProjectId ?? selectedProjectId;
      if (!targetId) return;
      await qc.invalidateQueries({ queryKey: ['studio', 'assets', targetId] });
    },
    [qc, selectedProjectId]
  );

  const uploadAssetAction = useCallback(
    async (file: File, retentionMode: RetentionMode) => {
      if (!selectedProjectId) {
        throw new Error('Select a project first');
      }
      await uploadProjectFile(selectedProjectId, file, { retentionMode });
      setMediaRefreshSignal((n) => n + 1);
      await qc.invalidateQueries({ queryKey: ['studio', 'assets', selectedProjectId] });
    },
    [qc, selectedProjectId]
  );

  const refreshTaskPacks = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['studio', 'task-packs'] });
  }, [qc]);

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId) ?? null,
    [workspaces, selectedWorkspaceId]
  );
  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const value: StudioContextValue = {
    readyState: healthQuery.data?.ready ?? null,
    nodeInfo: healthQuery.data?.node ?? null,
    healthLoading: healthQuery.isLoading || healthQuery.isFetching,
    healthError: healthQuery.error ? getStudioErrorMessage(healthQuery.error) : null,
    refreshHealth,

    setupStatus: setupStatusQuery.data ?? null,
    refreshSetupStatus,
    user,
    authLoading: sessionQuery.isLoading || setupStatusQuery.isLoading,
    authError,
    loginUser,
    bootstrapOwner,
    logoutUser,

    workspaces,
    workspacesLoading: workspacesQuery.isLoading,
    workspacesError: workspacesQuery.error ? getStudioErrorMessage(workspacesQuery.error) : null,
    selectedWorkspaceId,
    setSelectedWorkspaceId,
    selectedWorkspace,
    createWorkspaceAction,

    projects,
    projectsLoading: projectsQuery.isLoading,
    projectsError: projectsQuery.error ? getStudioErrorMessage(projectsQuery.error) : null,
    selectedProjectId,
    setSelectedProjectId,
    selectedProject,
    createProjectAction,

    assets: assetsQuery.data ?? [],
    assetsLoading: assetsQuery.isLoading,
    assetsError: assetsQuery.error ? getStudioErrorMessage(assetsQuery.error) : null,
    refreshAssets,
    uploadAssetAction,

    taskPacks: taskPacksQuery.data ?? [],
    refreshTaskPacks,

    mediaRefreshSignal,
    bumpMediaRefresh: () => setMediaRefreshSignal((n) => n + 1),
    jobsRefreshSignal,
    bumpJobsRefresh: () => setJobsRefreshSignal((n) => n + 1),

    browserOffline,
    offlinePendingCount
  };

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used inside StudioProvider');
  }
  return ctx;
}
