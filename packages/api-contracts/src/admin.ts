import { type Static, Type } from '@sinclair/typebox';
import { LiveSessionSchema } from './live.js';
import { AuditEventSchema } from './workspaces.js';

export const AdminResourceSlotSchema = Type.Object({
  slot_key: Type.String(),
  owner_job_id: Type.Union([Type.String(), Type.Null()]),
  owner_job_kind: Type.Union([Type.String(), Type.Null()]),
  lease_expires_at: Type.Union([Type.String(), Type.Null()])
});
export type AdminResourceSlot = Static<typeof AdminResourceSlotSchema>;

export const AdminOverviewResponseSchema = Type.Object({
  authorized_workspace_ids: Type.Array(Type.String()),
  counts: Type.Object({
    workspaces: Type.Integer({ minimum: 0 }),
    projects: Type.Integer({ minimum: 0 }),
    users: Type.Integer({ minimum: 0 }),
    active_devices: Type.Integer({ minimum: 0 }),
    media_assets: Type.Integer({ minimum: 0 }),
    active_jobs: Type.Integer({ minimum: 0 }),
    active_live_sessions: Type.Integer({ minimum: 0 }),
    total_live_sessions: Type.Integer({ minimum: 0 }),
    audit_events_24h: Type.Integer({ minimum: 0 })
  }),
  resource_slots: Type.Array(AdminResourceSlotSchema),
  policy: Type.Object({
    require_signed_model_deployments: Type.Boolean(),
    max_concurrent_heavy_jobs: Type.Integer({ minimum: 1 })
  }),
  generated_at: Type.String()
});
export type AdminOverviewResponse = Static<typeof AdminOverviewResponseSchema>;

export const AdminWorkspaceRowSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  role: Type.String(),
  member_count: Type.Integer({ minimum: 0 }),
  project_count: Type.Integer({ minimum: 0 }),
  device_count: Type.Integer({ minimum: 0 }),
  asset_count: Type.Integer({ minimum: 0 }),
  created_at: Type.String()
});
export type AdminWorkspaceRow = Static<typeof AdminWorkspaceRowSchema>;

export const AdminWorkspaceListResponseSchema = Type.Object({
  workspaces: Type.Array(AdminWorkspaceRowSchema)
});
export type AdminWorkspaceListResponse = Static<typeof AdminWorkspaceListResponseSchema>;

export const AdminUserMembershipSchema = Type.Object({
  workspace_id: Type.String(),
  workspace_name: Type.String(),
  role: Type.String(),
  status: Type.String()
});

export const AdminUserRowSchema = Type.Object({
  id: Type.String(),
  email: Type.String(),
  display_name: Type.String(),
  created_at: Type.String(),
  workspaces: Type.Array(AdminUserMembershipSchema)
});
export type AdminUserRow = Static<typeof AdminUserRowSchema>;

export const AdminUserListResponseSchema = Type.Object({
  users: Type.Array(AdminUserRowSchema)
});
export type AdminUserListResponse = Static<typeof AdminUserListResponseSchema>;

export const AdminLiveSessionListResponseSchema = Type.Object({
  sessions: Type.Array(LiveSessionSchema)
});
export type AdminLiveSessionListResponse = Static<typeof AdminLiveSessionListResponseSchema>;

export const AdminJobRowSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  task_pack_id: Type.String(),
  task_pack_version: Type.String(),
  state: Type.String(),
  progress_percent: Type.Integer({ minimum: 0, maximum: 100 }),
  created_at: Type.String(),
  updated_at: Type.String()
});
export type AdminJobRow = Static<typeof AdminJobRowSchema>;

export const AdminJobListResponseSchema = Type.Object({
  jobs: Type.Array(AdminJobRowSchema)
});
export type AdminJobListResponse = Static<typeof AdminJobListResponseSchema>;

export const AdminDeviceRowSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  label: Type.String(),
  status: Type.String(),
  platform: Type.String(),
  browser: Type.String(),
  last_seen_at: Type.Union([Type.String(), Type.Null()]),
  revoked_at: Type.Union([Type.String(), Type.Null()])
});
export type AdminDeviceRow = Static<typeof AdminDeviceRowSchema>;

export const AdminDeviceListResponseSchema = Type.Object({
  devices: Type.Array(AdminDeviceRowSchema)
});
export type AdminDeviceListResponse = Static<typeof AdminDeviceListResponseSchema>;

export const AdminAuditListResponseSchema = Type.Object({
  events: Type.Array(AuditEventSchema)
});
export type AdminAuditListResponse = Static<typeof AdminAuditListResponseSchema>;

export const AdminTerminateLiveSessionResponseSchema = Type.Object({
  session: LiveSessionSchema,
  terminated_by_user_id: Type.String()
});
export type AdminTerminateLiveSessionResponse = Static<
  typeof AdminTerminateLiveSessionResponseSchema
>;

export const AdminGovernanceTaskPackEntrySchema = Type.Object({
  id: Type.String(),
  versions: Type.Array(Type.String()),
  adapters: Type.Array(Type.String()),
  licences: Type.Array(Type.String()),
  restricted_flag: Type.Boolean()
});
export type AdminGovernanceTaskPackEntry = Static<typeof AdminGovernanceTaskPackEntrySchema>;

export const AdminGovernanceStatusResponseSchema = Type.Object({
  generated_at: Type.String(),
  migrations_applied_count: Type.Integer(),
  task_pack_count: Type.Integer(),
  task_pack_manifest_count: Type.Integer(),
  task_packs: Type.Array(AdminGovernanceTaskPackEntrySchema),
  sbom_present: Type.Boolean(),
  sbom_app_version: Type.Union([Type.String(), Type.Null()]),
  sbom_spec_version: Type.Union([Type.String(), Type.Null()]),
  sbom_component_count: Type.Integer(),
  sbom_restricted_count: Type.Integer(),
  p63_b_status: Type.Union([Type.Literal('PRESENT'), Type.Literal('BLOCKED_BY_EXTERNAL_INPUT')])
});
export type AdminGovernanceStatusResponse = Static<typeof AdminGovernanceStatusResponseSchema>;
