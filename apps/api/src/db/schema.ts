import {
  bigint,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const userSessions = pgTable('user_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  csrfToken: text('csrf_token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow()
});

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerUserId: text('owner_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  settingsJson: jsonb('settings_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const memberships = pgTable(
  'memberships',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId] })]
);

export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  status: text('status').notNull().default('active'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const captureSessions = pgTable('capture_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  deviceId: text('device_id'),
  operatorUserId: text('operator_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  captureContextJson: jsonb('capture_context_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({})
});

export const mediaAssets = pgTable('media_assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  captureSessionId: text('capture_session_id').references(() => captureSessions.id, {
    onDelete: 'set null'
  }),
  parentAssetId: text('parent_asset_id'),
  assetKind: text('asset_kind').notNull(),
  storageKey: text('storage_key').notNull().unique(),
  quarantineStorageKey: text('quarantine_storage_key'),
  originalFilename: text('original_filename').notNull(),
  mimeType: text('mime_type').notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  width: integer('width'),
  height: integer('height'),
  durationMs: integer('duration_ms'),
  capturedAt: timestamp('captured_at', { withTimezone: true }),
  ingestedAt: timestamp('ingested_at', { withTimezone: true }).notNull().defaultNow(),
  state: text('state').notNull().default('ready'),
  retentionMode: text('retention_mode').notNull().default('standard'),
  retentionExpiresAt: timestamp('retention_expires_at', { withTimezone: true }),
  verifiedProbedAt: timestamp('verified_probed_at', { withTimezone: true }),
  probedMetadataJson: jsonb('probed_metadata_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  clientDeclaredMetadataJson: jsonb('client_declared_metadata_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  verificationErrorCode: text('verification_error_code'),
  verificationErrorMessage: text('verification_error_message'),
  softDeletedAt: timestamp('soft_deleted_at', { withTimezone: true }),
  softDeletedByUserId: text('soft_deleted_by_user_id').references(() => users.id),
  softDeleteReason: text('soft_delete_reason'),
  purgeEligibleAt: timestamp('purge_eligible_at', { withTimezone: true }),
  purgedAt: timestamp('purged_at', { withTimezone: true }),
  purgedByUserId: text('purged_by_user_id').references(() => users.id),
  purgeExceptionReason: text('purge_exception_reason'),
  integrityAnomalyCode: text('integrity_anomaly_code'),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({})
});

export const uploadSessions = pgTable('upload_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  assetId: text('asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  uploadTokenHash: text('upload_token_hash').notNull(),
  expectedSize: bigint('expected_size', { mode: 'number' }).notNull(),
  chunkSize: integer('chunk_size').notNull(),
  receivedBytes: bigint('received_bytes', { mode: 'number' }).notNull().default(0),
  originalFilename: text('original_filename').notNull(),
  mimeType: text('mime_type').notNull(),
  state: text('state').notNull().default('open'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const uploadChunks = pgTable(
  'upload_chunks',
  {
    uploadId: text('upload_id')
      .notNull()
      .references(() => uploadSessions.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [primaryKey({ columns: [table.uploadId, table.chunkIndex] })]
);

export const mediaDerivatives = pgTable('media_derivatives', {
  id: text('id').primaryKey(),
  sourceAssetId: text('source_asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'cascade' }),
  derivativeKind: text('derivative_kind').notNull(),
  status: text('status').notNull().default('ready'),
  storageKey: text('storage_key').unique(),
  mimeType: text('mime_type').notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }),
  sha256: text('sha256'),
  transformVersion: text('transform_version').notNull(),
  parametersJson: jsonb('parameters_json').$type<Record<string, unknown>>().notNull().default({}),
  workerId: text('worker_id'),
  leaseToken: text('lease_token'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  attempt: integer('attempt').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const mediaVerificationJobs = pgTable('media_verification_jobs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  verificationMode: text('verification_mode').notNull(),
  state: text('state').notNull(),
  workerId: text('worker_id'),
  leaseToken: text('lease_token'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  attempt: integer('attempt').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  probedMetadataJson: jsonb('probed_metadata_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  requestedByUserId: text('requested_by_user_id').references(() => users.id),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const mediaRetentionHolds = pgTable('media_retention_holds', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  holdKind: text('hold_kind').notNull(),
  reason: text('reason').notNull(),
  placedByUserId: text('placed_by_user_id')
    .notNull()
    .references(() => users.id),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  releasedByUserId: text('released_by_user_id').references(() => users.id),
  releaseReason: text('release_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const mediaRetentionEvents = pgTable('media_retention_events', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  eventType: text('event_type').notNull(),
  actorUserId: text('actor_user_id').references(() => users.id),
  previousState: text('previous_state'),
  newState: text('new_state'),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const runtimeResourceSlots = pgTable('runtime_resource_slots', {
  slotKey: text('slot_key').primaryKey(),
  slotClass: text('slot_class').notNull(),
  ownerJobId: text('owner_job_id'),
  ownerJobKind: text('owner_job_kind'),
  workerId: text('worker_id'),
  leaseToken: text('lease_token'),
  acquiredAt: timestamp('acquired_at', { withTimezone: true }),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true })
});

export const auditEvents = pgTable('audit_events', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').notNull(),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  platform: text('platform').notNull().default('unknown'),
  browser: text('browser').notNull().default('unknown'),
  capabilityJson: jsonb('capability_json').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('active'),
  pairedBy: text('paired_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
});

export const pairingSessions = pgTable('pairing_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  tokenHash: text('token_hash').notNull().unique(),
  state: text('state').notNull().default('pending'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  deviceId: text('device_id').references(() => devices.id, { onDelete: 'set null' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const deviceSessions = pgTable('device_sessions', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow()
});

export const taskPacks = pgTable('task_packs', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  description: text('description').notNull().default(''),
  domain: text('domain').notNull(),
  publisher: text('publisher').notNull().default('local-platform'),
  currentStatus: text('current_status').notNull().default('enabled'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const taskPackVersions = pgTable('task_pack_versions', {
  id: text('id').primaryKey(),
  taskPackId: text('task_pack_id')
    .notNull()
    .references(() => taskPacks.id, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  manifestVersion: text('manifest_version').notNull().default('1'),
  manifestJson: jsonb('manifest_json').$type<Record<string, unknown>>().notNull(),
  manifestSha256: text('manifest_sha256').notNull(),
  parametersSchemaJson: jsonb('parameters_schema_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  resultSchemaJson: jsonb('result_schema_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  compatibilityJson: jsonb('compatibility_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  licenceJson: jsonb('licence_json').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('enabled'),
  publishedBy: text('published_by').references(() => users.id, { onDelete: 'set null' }),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow()
});

export const modelArtifacts = pgTable('model_artifacts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  framework: text('framework').notNull(),
  storageKey: text('storage_key'),
  sha256: text('sha256').notNull(),
  licenceJson: jsonb('licence_json').$type<Record<string, unknown>>().notNull().default({}),
  provenanceJson: jsonb('provenance_json').$type<Record<string, unknown>>().notNull().default({}),
  runtimeRequirementsJson: jsonb('runtime_requirements_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const analysisJobs = pgTable('analysis_jobs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  taskPackId: text('task_pack_id').notNull(),
  taskPackVersion: text('task_pack_version').notNull(),
  taskPackVersionId: text('task_pack_version_id').references(() => taskPackVersions.id, {
    onDelete: 'restrict'
  }),
  manifestSha256: text('manifest_sha256'),
  requestedBy: text('requested_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  idempotencyKey: text('idempotency_key'),
  state: text('state').notNull().default('queued'),
  priority: integer('priority').notNull().default(0),
  parametersJson: jsonb('parameters_json').$type<Record<string, unknown>>().notNull().default({}),
  inputManifestJson: jsonb('input_manifest_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  progressStage: text('progress_stage').notNull().default('queued'),
  progressPercent: integer('progress_percent').notNull().default(0),
  workerId: text('worker_id'),
  leaseToken: text('lease_token'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull().defaultNow(),
  timeoutSeconds: integer('timeout_seconds').notNull().default(300),
  attempt: integer('attempt').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true })
});

export const jobInputs = pgTable(
  'job_inputs',
  {
    jobId: text('job_id')
      .notNull()
      .references(() => analysisJobs.id, { onDelete: 'cascade' }),
    mediaAssetId: text('media_asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    role: text('role').notNull().default('primary'),
    inputOrder: integer('input_order').notNull().default(0),
    inputDerivativeId: text('input_derivative_id').references(() => mediaDerivatives.id, {
      onDelete: 'restrict'
    }),
    restorationRunId: text('restoration_run_id').references(() => restorationRuns.id, {
      onDelete: 'restrict'
    }),
    qualityAssessmentId: text('quality_assessment_id').references(() => qualityAssessments.id, {
      onDelete: 'restrict'
    })
  },
  (table) => [primaryKey({ columns: [table.jobId, table.mediaAssetId] })]
);

export const jobEvents = pgTable('job_events', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .references(() => analysisJobs.id, { onDelete: 'cascade' }),
  sequence: integer('sequence').notNull(),
  eventType: text('event_type').notNull(),
  progressStage: text('progress_stage'),
  progressPercent: integer('progress_percent'),
  messageCode: text('message_code').notNull(),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const analysisResults = pgTable('analysis_results', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .unique()
    .references(() => analysisJobs.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  schemaVersion: text('schema_version').notNull().default('1.0'),
  status: text('status').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
  qualityJson: jsonb('quality_json').$type<Record<string, unknown>>().notNull().default({}),
  limitationsJson: jsonb('limitations_json').$type<string[]>().notNull().default([]),
  executionJson: jsonb('execution_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const calibrationProfiles = pgTable('calibration_profiles', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  deviceId: text('device_id').references(() => devices.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  version: integer('version').notNull().default(1),
  supersedesProfileId: text('supersedes_profile_id'),
  method: text('method').notNull(),
  cameraModel: text('camera_model').notNull().default('pinhole_brown_conrady'),
  cameraMode: text('camera_mode').notNull().default('unspecified'),
  parametersJson: jsonb('parameters_json').$type<Record<string, unknown>>().notNull().default({}),
  referenceTargetJson: jsonb('reference_target_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  uncertaintyJson: jsonb('uncertainty_json').$type<Record<string, unknown>>().notNull().default({}),
  validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
  validUntil: timestamp('valid_until', { withTimezone: true }),
  status: text('status').notNull().default('active'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
});

export const measurements = pgTable('measurements', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  mediaAssetId: text('media_asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  resultId: text('result_id').references(() => analysisResults.id, { onDelete: 'set null' }),
  calibrationProfileId: text('calibration_profile_id').references(() => calibrationProfiles.id, {
    onDelete: 'set null'
  }),
  measurementKind: text('measurement_kind').notNull(),
  label: text('label'),
  value: doublePrecision('value').notNull(),
  unit: text('unit').notNull(),
  coordinateSpace: text('coordinate_space').notNull(),
  geometryJson: jsonb('geometry_json').$type<Record<string, unknown>>().notNull().default({}),
  uncertaintyJson: jsonb('uncertainty_json').$type<Record<string, unknown>>().notNull().default({}),
  provenanceJson: jsonb('provenance_json').$type<Record<string, unknown>>().notNull().default({}),
  method: text('method').notNull(),
  validityStatus: text('validity_status').notNull(),
  warningsJson: jsonb('warnings_json').$type<string[]>().notNull().default([]),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const resultCorrections = pgTable('result_corrections', {
  id: text('id').primaryKey(),
  resultId: text('result_id')
    .notNull()
    .references(() => analysisResults.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  authorUserId: text('author_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  correctionType: text('correction_type').notNull(),
  targetInstanceId: text('target_instance_id'),
  originalLabel: text('original_label'),
  correctedLabel: text('corrected_label'),
  countDelta: integer('count_delta').notNull().default(0),
  foreignCountDelta: integer('foreign_count_delta').notNull().default(0),
  geometryJson: jsonb('geometry_json').$type<Record<string, unknown>>().notNull().default({}),
  rationale: text('rationale').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const annotations = pgTable('annotations', {
  id: text('id').primaryKey(),
  resultId: text('result_id')
    .notNull()
    .references(() => analysisResults.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  mediaAssetId: text('media_asset_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  authorUserId: text('author_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  kind: text('kind').notNull(),
  body: text('body').notNull(),
  geometryJson: jsonb('geometry_json').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('open'),
  resolvedByUserId: text('resolved_by_user_id').references(() => users.id, {
    onDelete: 'set null'
  }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  revision: integer('revision').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const reviewRecords = pgTable('review_records', {
  id: text('id').primaryKey(),
  resultId: text('result_id')
    .notNull()
    .references(() => analysisResults.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  reviewerUserId: text('reviewer_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  decision: text('decision').notNull(),
  rationale: text('rationale').notNull(),
  evidenceRefsJson: jsonb('evidence_refs_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  provenanceSnapshotSha256: text('provenance_snapshot_sha256').notNull(),
  revision: integer('revision').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const exportArtifacts = pgTable('export_artifacts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  resultId: text('result_id')
    .notNull()
    .references(() => analysisResults.id, { onDelete: 'cascade' }),
  requestedByUserId: text('requested_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  format: text('format').notNull(),
  redacted: boolean('redacted').notNull().default(true),
  storageKey: text('storage_key').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  manifestJson: jsonb('manifest_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const annotationDrafts = pgTable('annotation_drafts', {
  id: text('id').primaryKey(),
  resultId: text('result_id')
    .notNull()
    .unique()
    .references(() => analysisResults.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  content: text('content').notNull().default(''),
  revision: integer('revision').notNull().default(1),
  updatedByUserId: text('updated_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const syncOperationReceipts = pgTable('sync_operation_receipts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  actorUserId: text('actor_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  clientOpId: text('client_op_id').notNull(),
  opType: text('op_type').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id'),
  outcome: text('outcome').notNull(),
  responseJson: jsonb('response_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const qualityProfiles = pgTable('quality_profiles', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'restrict' }),
  taskPackId: text('task_pack_id')
    .notNull()
    .references(() => taskPacks.id, { onDelete: 'restrict' }),
  taskPackVersionId: text('task_pack_version_id').references(() => taskPackVersions.id, {
    onDelete: 'restrict'
  }),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  thresholdsJson: jsonb('thresholds_json').$type<Record<string, unknown>>().notNull(),
  profileSha256: text('profile_sha256').notNull(),
  status: text('status').notNull().default('active'),
  createdByUserId: text('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const restorationProfiles = pgTable('restoration_profiles', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  operationsSchemaJson: jsonb('operations_schema_json').$type<Record<string, unknown>>().notNull(),
  allowedForQuantitativeMeasurement: boolean('allowed_for_quantitative_measurement')
    .notNull()
    .default(false),
  validationEvidenceJson: jsonb('validation_evidence_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  profileSha256: text('profile_sha256').notNull(),
  status: text('status').notNull().default('active'),
  createdByUserId: text('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const qualityAssessments = pgTable('quality_assessments', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  derivativeId: text('derivative_id').references(() => mediaDerivatives.id, {
    onDelete: 'restrict'
  }),
  qualityProfileId: text('quality_profile_id')
    .notNull()
    .references(() => qualityProfiles.id, { onDelete: 'restrict' }),
  qualityProfileVersion: integer('quality_profile_version').notNull(),
  qualityProfileSha256: text('quality_profile_sha256').notNull(),
  verdict: text('verdict').notNull(),
  metricsJson: jsonb('metrics_json').$type<Record<string, unknown>>().notNull(),
  warningsJson: jsonb('warnings_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  recommendationsJson: jsonb('recommendations_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  assessmentVersion: text('assessment_version').notNull(),
  requestedByUserId: text('requested_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const restorationRuns = pgTable('restoration_runs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  sourceAssetId: text('source_asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  outputDerivativeId: text('output_derivative_id').references(() => mediaDerivatives.id, {
    onDelete: 'restrict'
  }),
  restorationProfileId: text('restoration_profile_id')
    .notNull()
    .references(() => restorationProfiles.id, { onDelete: 'restrict' }),
  restorationProfileVersion: integer('restoration_profile_version').notNull(),
  restorationProfileSha256: text('restoration_profile_sha256').notNull(),
  allowedForQuantitativeMeasurement: boolean('allowed_for_quantitative_measurement')
    .notNull()
    .default(false),
  parametersJson: jsonb('parameters_json').$type<Record<string, unknown>>().notNull().default({}),
  algorithmVersion: text('algorithm_version').notNull(),
  cautionFlagsJson: jsonb('caution_flags_json').$type<string[]>().notNull().default([]),
  status: text('status').notNull(),
  requestedByUserId: text('requested_by_user_id').references(() => users.id),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true })
});
