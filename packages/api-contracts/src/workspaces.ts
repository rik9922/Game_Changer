import { type Static, Type } from '@sinclair/typebox';

export const WorkspaceRoleSchema = Type.Union([
  Type.Literal('owner'),
  Type.Literal('admin'),
  Type.Literal('member'),
  Type.Literal('viewer')
]);

export const AssignableWorkspaceRoleSchema = Type.Union([
  Type.Literal('admin'),
  Type.Literal('member'),
  Type.Literal('viewer')
]);

export const WorkspaceSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  owner_user_id: Type.String(),
  role: WorkspaceRoleSchema,
  created_at: Type.String()
});

export const CreateWorkspaceRequestSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 })
});

export const WorkspaceListResponseSchema = Type.Object({
  workspaces: Type.Array(WorkspaceSchema)
});

export const ProjectSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  name: Type.String(),
  description: Type.Union([Type.String(), Type.Null()]),
  status: Type.String(),
  created_by: Type.String(),
  created_at: Type.String()
});

export const CreateProjectRequestSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  description: Type.Optional(Type.Union([Type.String({ maxLength: 1000 }), Type.Null()]))
});

export const ProjectListResponseSchema = Type.Object({
  projects: Type.Array(ProjectSchema)
});

export const WorkspaceMemberSchema = Type.Object({
  user_id: Type.String(),
  email: Type.String(),
  display_name: Type.String(),
  role: WorkspaceRoleSchema,
  status: Type.String(),
  joined_at: Type.String()
});

export const WorkspaceMemberListResponseSchema = Type.Object({
  members: Type.Array(WorkspaceMemberSchema)
});

export const AddWorkspaceMemberRequestSchema = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 254 }),
  role: AssignableWorkspaceRoleSchema
});

export const UpdateWorkspaceMemberRoleRequestSchema = Type.Object({
  role: AssignableWorkspaceRoleSchema
});

export const AuditEventSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.Union([Type.String(), Type.Null()]),
  actor_user_id: Type.Union([Type.String(), Type.Null()]),
  action: Type.String(),
  resource_type: Type.String(),
  resource_id: Type.String(),
  details: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String()
});

export const AuditEventListResponseSchema = Type.Object({
  events: Type.Array(AuditEventSchema)
});

export type WorkspaceRole = Static<typeof WorkspaceRoleSchema>;
export type AssignableWorkspaceRole = Static<typeof AssignableWorkspaceRoleSchema>;
export type Workspace = Static<typeof WorkspaceSchema>;
export type CreateWorkspaceRequest = Static<typeof CreateWorkspaceRequestSchema>;
export type WorkspaceListResponse = Static<typeof WorkspaceListResponseSchema>;
export type Project = Static<typeof ProjectSchema>;
export type CreateProjectRequest = Static<typeof CreateProjectRequestSchema>;
export type ProjectListResponse = Static<typeof ProjectListResponseSchema>;
export type WorkspaceMember = Static<typeof WorkspaceMemberSchema>;
export type WorkspaceMemberListResponse = Static<typeof WorkspaceMemberListResponseSchema>;
export type AddWorkspaceMemberRequest = Static<typeof AddWorkspaceMemberRequestSchema>;
export type UpdateWorkspaceMemberRoleRequest = Static<
  typeof UpdateWorkspaceMemberRoleRequestSchema
>;
export type AuditEvent = Static<typeof AuditEventSchema>;
export type AuditEventListResponse = Static<typeof AuditEventListResponseSchema>;
