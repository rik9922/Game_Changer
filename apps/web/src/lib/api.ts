import type {
  AssignableWorkspaceRole,
  AuditEvent,
  AuditEventListResponse,
  ErrorEnvelope,
  FinalizeUploadResponse,
  HealthReadyResponse,
  MeResponse,
  MediaAsset,
  MediaAssetListResponse,
  MediaVerifyResponse,
  NodeSummaryResponse,
  Project,
  ProjectListResponse,
  SessionResponse,
  UploadChunkResponse,
  UploadSessionResponse,
  Workspace,
  WorkspaceListResponse,
  WorkspaceMember,
  WorkspaceMemberListResponse
} from '@camera-intel/api-contracts';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { expectedStatuses?: number[] } = {}
): Promise<{ status: number; data: T }> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (options.method ?? 'GET').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
    headers.set('x-csrf-token', csrfToken);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include'
  });

  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as unknown) : {};

  const allowed = options.expectedStatuses;
  if (!response.ok && (!allowed || !allowed.includes(response.status))) {
    const errEnv = parsed as Partial<ErrorEnvelope>;
    const code = errEnv.error?.code ?? `HTTP_${response.status}`;
    const message = errEnv.error?.message ?? `Request failed with status ${response.status}`;
    throw new ApiClientError(response.status, code, message);
  }

  return { status: response.status, data: parsed as T };
}

export async function fetchNodeHealth(): Promise<{
  readyStatus: number;
  ready: HealthReadyResponse;
  node: NodeSummaryResponse;
}> {
  const [readyRes, nodeRes] = await Promise.all([
    requestJson<HealthReadyResponse>('/health/ready', { expectedStatuses: [200, 503] }),
    requestJson<NodeSummaryResponse>('/api/v1/node')
  ]);
  return { readyStatus: readyRes.status, ready: readyRes.data, node: nodeRes.data };
}

export async function getCurrentSession(): Promise<MeResponse | null> {
  try {
    const res = await requestJson<MeResponse>('/api/v1/me');
    setCsrfToken(res.data.csrf_token);
    return res.data;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw err;
  }
}

export async function login(email: string, password: string): Promise<SessionResponse> {
  const res = await requestJson<SessionResponse>('/api/v1/auth/session', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
  setCsrfToken(res.data.csrf_token);
  return res.data;
}

export async function logout(): Promise<void> {
  await requestJson<{ ok: true }>('/api/v1/auth/session', { method: 'DELETE' });
  setCsrfToken(null);
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const res = await requestJson<WorkspaceListResponse>('/api/v1/workspaces');
  return res.data.workspaces;
}

export async function createWorkspace(name: string): Promise<Workspace> {
  const res = await requestJson<Workspace>('/api/v1/workspaces', {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  return res.data;
}

export async function listProjects(workspaceId: string): Promise<Project[]> {
  const res = await requestJson<ProjectListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`
  );
  return res.data.projects;
}

export async function createProject(
  workspaceId: string,
  name: string,
  description: string | null
): Promise<Project> {
  const res = await requestJson<Project>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`,
    {
      method: 'POST',
      body: JSON.stringify({ name, description })
    }
  );
  return res.data;
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const res = await requestJson<WorkspaceMemberListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`
  );
  return res.data.members;
}

export async function addWorkspaceMember(
  workspaceId: string,
  email: string,
  role: AssignableWorkspaceRole
): Promise<WorkspaceMember> {
  const res = await requestJson<WorkspaceMember>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ email, role })
    }
  );
  return res.data;
}

export async function revokeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
  await requestJson<{ ok: true }>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' }
  );
}

export async function listAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
  const res = await requestJson<AuditEventListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/audit-events`
  );
  return res.data.events;
}

export async function listProjectAssets(projectId: string): Promise<MediaAsset[]> {
  const res = await requestJson<MediaAssetListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/assets`
  );
  return res.data.assets;
}

export async function uploadProjectFile(
  projectId: string,
  file: File,
  chunkSize = 1024 * 1024
): Promise<FinalizeUploadResponse> {
  const initRes = await requestJson<UploadSessionResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/uploads`,
    {
      method: 'POST',
      body: JSON.stringify({
        original_filename: file.name,
        mime_type: file.type || 'application/octet-stream',
        expected_size: file.size,
        chunk_size: chunkSize
      })
    }
  );

  const session = initRes.data;
  for (let i = 0; i < session.total_chunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    await requestJson<UploadChunkResponse>(
      `/api/v1/uploads/${encodeURIComponent(session.id)}/chunks/${i}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: slice
      }
    );
  }

  const finalRes = await requestJson<FinalizeUploadResponse>(
    `/api/v1/uploads/${encodeURIComponent(session.id)}/finalize`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return finalRes.data;
}

export async function verifyAssetIntegrity(assetId: string): Promise<MediaVerifyResponse> {
  const res = await requestJson<MediaVerifyResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/verify`
  );
  return res.data;
}

export async function deleteAsset(assetId: string): Promise<void> {
  await requestJson<{ ok: true }>(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
    method: 'DELETE'
  });
}
