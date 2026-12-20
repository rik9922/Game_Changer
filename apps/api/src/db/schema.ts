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
  createdByDeviceId: text('created_by_device_id').references(() => devices.id, {
    onDelete: 'set null'
  }),
  uploadTokenHash: text('upload_token_hash').notNull(),
  expectedSize: bigint('expected_size', { mode: 'number' }).notNull(),
  chunkSize: integer('chunk_size').notNull(),
  receivedBytes: bigint('received_bytes', { mode: 'number' }).notNull().default(0),
  originalFilename: text('original_filename').notNull(),
  mimeType: text('mime_type').notNull(),
  state: text('state').notNull().default('open'),
  finalizingStartedAt: timestamp('finalizing_started_at', { withTimezone: true }),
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
  artifactKind: text('artifact_kind').notNull().default('builtin_adapter'),
  lifecycleStatus: text('lifecycle_status').notNull().default('approved'),
  architecture: text('architecture'),
  trainingRunId: text('training_run_id'),
  datasetVersionId: text('dataset_version_id').references(() => trainingDatasetVersions.id, {
    onDelete: 'restrict'
  }),
  inputSpecJson: jsonb('input_spec_json').$type<Record<string, unknown>>().notNull().default({}),
  outputSpecJson: jsonb('output_spec_json').$type<Record<string, unknown>>().notNull().default({}),
  signatureAlgorithm: text('signature_algorithm'),
  signatureB64: text('signature_b64'),
  signingKeyId: text('signing_key_id'),
  signedAt: timestamp('signed_at', { withTimezone: true }),
  approvedByUserId: text('approved_by_user_id').references(() => users.id, {
    onDelete: 'set null'
  }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  approvalRationale: text('approval_rationale'),
  qualificationStatus: text('qualification_status').notNull().default('unqualified'),
  qualificationProtocolId: text('qualification_protocol_id'),
  qualificationSummaryJson: jsonb('qualification_summary_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  modelCardJson: jsonb('model_card_json').$type<Record<string, unknown>>().notNull().default({}),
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
  taskPackVersionId: text('task_pack_version_id').references(() => taskPackVersions.id, {
    onDelete: 'restrict'
  }),
  taskPackManifestSha256: text('task_pack_manifest_sha256'),
  modelDeploymentId: text('model_deployment_id'),
  modelArtifactId: text('model_artifact_id').references(() => modelArtifacts.id, {
    onDelete: 'restrict'
  }),
  modelArtifactKind: text('model_artifact_kind'),
  modelName: text('model_name'),
  modelVersion: text('model_version'),
  modelSha256: text('model_sha256'),
  modelSignatureStatus: text('model_signature_status'),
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

export const trainingAuthorizations = pgTable('training_authorizations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  scopeType: text('scope_type').notNull(),
  targetAssetId: text('target_asset_id').references(() => mediaAssets.id, { onDelete: 'restrict' }),
  targetProjectId: text('target_project_id').references(() => projects.id, {
    onDelete: 'restrict'
  }),
  targetCaptureSessionId: text('target_capture_session_id').references(() => captureSessions.id, {
    onDelete: 'restrict'
  }),
  authorizedBasis: text('authorized_basis').notNull(),
  sourceReference: text('source_reference').notNull(),
  allowedPurposesJson: jsonb('allowed_purposes_json')
    .$type<string[]>()
    .notNull()
    .default(['model_training']),
  supersedesAuthorizationId: text('supersedes_authorization_id'),
  grantedByUserId: text('granted_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  status: text('status').notNull().default('active'),
  withdrawnByUserId: text('withdrawn_by_user_id').references(() => users.id, {
    onDelete: 'restrict'
  }),
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  withdrawalReason: text('withdrawal_reason')
});

export const trainingEligibilityRecords = pgTable('training_eligibility_records', {
  id: text('id').primaryKey(),
  assetId: text('asset_id')
    .notNull()
    .unique()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  authorizationId: text('authorization_id').references(() => trainingAuthorizations.id, {
    onDelete: 'restrict'
  }),
  status: text('status').notNull(),
  reason: text('reason').notNull(),
  changedByUserId: text('changed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const trainingEligibilityEvents = pgTable('training_eligibility_events', {
  id: text('id').primaryKey(),
  eligibilityRecordId: text('eligibility_record_id').references(
    () => trainingEligibilityRecords.id,
    {
      onDelete: 'restrict'
    }
  ),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  authorizationId: text('authorization_id').references(() => trainingAuthorizations.id, {
    onDelete: 'restrict'
  }),
  previousStatus: text('previous_status'),
  newStatus: text('new_status').notNull(),
  reason: text('reason').notNull(),
  changedByUserId: text('changed_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const assetAnnotations = pgTable('asset_annotations', {
  id: text('id').primaryKey(),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  annotationType: text('annotation_type').notNull(),
  sourceOrigin: text('source_origin').notNull(),
  verificationStatus: text('verification_status').notNull().default('draft'),
  currentVersion: integer('current_version').notNull().default(1),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  payloadSha256: text('payload_sha256').notNull(),
  authorUserId: text('author_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  verifiedByUserId: text('verified_by_user_id').references(() => users.id, {
    onDelete: 'restrict'
  }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const assetAnnotationVersions = pgTable('asset_annotation_versions', {
  id: text('id').primaryKey(),
  annotationId: text('annotation_id')
    .notNull()
    .references(() => assetAnnotations.id, { onDelete: 'restrict' }),
  assetId: text('asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  version: integer('version').notNull(),
  annotationType: text('annotation_type').notNull(),
  sourceOrigin: text('source_origin').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  payloadSha256: text('payload_sha256').notNull(),
  authorUserId: text('author_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const mediaAcquisitionGroups = pgTable('media_acquisition_groups', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  specimenId: text('specimen_id'),
  sceneId: text('scene_id'),
  siteId: text('site_id'),
  acquisitionGroupKey: text('acquisition_group_key').notNull(),
  groupingSource: text('grouping_source').notNull(),
  updatedByUserId: text('updated_by_user_id').references(() => users.id, { onDelete: 'restrict' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const mediaPerceptualHashes = pgTable('media_perceptual_hashes', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  dhashHex: text('dhash_hex').notNull(),
  phashHex: text('phash_hex').notNull(),
  hsvHistJson: jsonb('hsv_hist_json').$type<number[]>().notNull(),
  algorithmVersion: text('algorithm_version').notNull().default('p17.perceptual.v1'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow()
});

export const trainingDatasets = pgTable('training_datasets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  problemType: text('problem_type').notNull(),
  description: text('description').notNull().default(''),
  createdByUserId: text('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const trainingDatasetVersions = pgTable('training_dataset_versions', {
  id: text('id').primaryKey(),
  datasetId: text('dataset_id')
    .notNull()
    .references(() => trainingDatasets.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  version: integer('version').notNull(),
  status: text('status').notNull().default('draft'),
  splitConfigJson: jsonb('split_config_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  classDistributionJson: jsonb('class_distribution_json')
    .$type<Record<string, number>>()
    .notNull()
    .default({}),
  qualityDistributionJson: jsonb('quality_distribution_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  leakageAuditJson: jsonb('leakage_audit_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  snapshotManifestJson: jsonb('snapshot_manifest_json').$type<Record<string, unknown> | null>(),
  snapshotSha256: text('snapshot_sha256'),
  publishedByUserId: text('published_by_user_id').references(() => users.id, {
    onDelete: 'restrict'
  }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const trainingDatasetSamples = pgTable(
  'training_dataset_samples',
  {
    datasetVersionId: text('dataset_version_id')
      .notNull()
      .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    inputSourceType: text('input_source_type').notNull().default('original'),
    assetSha256: text('asset_sha256').notNull(),
    annotationVersionId: text('annotation_version_id').references(
      () => assetAnnotationVersions.id,
      { onDelete: 'restrict' }
    ),
    annotationPayloadSha256: text('annotation_payload_sha256'),
    authorizationId: text('authorization_id').references(() => trainingAuthorizations.id, {
      onDelete: 'restrict'
    }),
    acquisitionGroupKey: text('acquisition_group_key').notNull(),
    split: text('split'),
    excludedReason: text('excluded_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.datasetVersionId, t.assetId] })]
);

export const datasetNearDuplicateReviews = pgTable('dataset_near_duplicate_reviews', {
  id: text('id').primaryKey(),
  datasetVersionId: text('dataset_version_id')
    .notNull()
    .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
  leftAssetId: text('left_asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  rightAssetId: text('right_asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  metricName: text('metric_name').notNull(),
  distanceScore: doublePrecision('distance_score').notNull(),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  resolutionStatus: text('resolution_status').notNull().default('unresolved'),
  reviewedByUserId: text('reviewed_by_user_id').references(() => users.id, {
    onDelete: 'restrict'
  }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  rationale: text('rationale'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const datasetComplianceEvents = pgTable('dataset_compliance_events', {
  id: text('id').primaryKey(),
  datasetVersionId: text('dataset_version_id')
    .notNull()
    .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  eventType: text('event_type').notNull(),
  affectedAssetId: text('affected_asset_id').references(() => mediaAssets.id, {
    onDelete: 'restrict'
  }),
  authorizationId: text('authorization_id').references(() => trainingAuthorizations.id, {
    onDelete: 'restrict'
  }),
  actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const datasetComplianceStatus = pgTable('dataset_compliance_status', {
  datasetVersionId: text('dataset_version_id')
    .primaryKey()
    .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  complianceState: text('compliance_state').notNull().default('clean'),
  withdrawnAssetCount: integer('withdrawn_asset_count').notNull().default(0),
  lastEventAt: timestamp('last_event_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const trainingJobs = pgTable('training_jobs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  datasetVersionId: text('dataset_version_id')
    .notNull()
    .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
  architecture: text('architecture').notNull(),
  hyperparametersJson: jsonb('hyperparameters_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  resourceBudgetJson: jsonb('resource_budget_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  idempotencyKey: text('idempotency_key'),
  state: text('state').notNull().default('queued'),
  progressStage: text('progress_stage').notNull().default('queued'),
  progressPercent: integer('progress_percent').notNull().default(0),
  workerId: text('worker_id'),
  leaseToken: text('lease_token'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  checkpointStorageKey: text('checkpoint_storage_key'),
  cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  requestedByUserId: text('requested_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true })
});

export const trainingRuns = pgTable('training_runs', {
  id: text('id').primaryKey(),
  trainingJobId: text('training_job_id')
    .notNull()
    .unique()
    .references(() => trainingJobs.id, { onDelete: 'restrict' }),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  datasetVersionId: text('dataset_version_id')
    .notNull()
    .references(() => trainingDatasetVersions.id, { onDelete: 'restrict' }),
  datasetSnapshotSha256: text('dataset_snapshot_sha256').notNull(),
  seed: integer('seed').notNull(),
  backendUsed: text('backend_used').notNull(),
  dependencyVersionsJson: jsonb('dependency_versions_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  epochMetricsJson: jsonb('epoch_metrics_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  validationMetricsJson: jsonb('validation_metrics_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  peakRssMb: doublePrecision('peak_rss_mb'),
  artifactStorageKey: text('artifact_storage_key'),
  artifactSha256: text('artifact_sha256'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const trustedSigningKeys = pgTable('trusted_signing_keys', {
  id: text('id').primaryKey(),
  keyId: text('key_id').notNull().unique(),
  algorithm: text('algorithm').notNull(),
  publicKeyPem: text('public_key_pem').notNull(),
  fingerprintSha256: text('fingerprint_sha256').notNull(),
  ownerLabel: text('owner_label').notNull(),
  status: text('status').notNull().default('active'),
  registeredByUserId: text('registered_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
});

export const modelEvaluationProtocols = pgTable('model_evaluation_protocols', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  taskType: text('task_type').notNull(),
  operatingEnvelopeJson: jsonb('operating_envelope_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  thresholdsJson: jsonb('thresholds_json').$type<Record<string, unknown>>().notNull().default({}),
  requireRealNonSynthetic: boolean('require_real_non_synthetic').notNull().default(true),
  requireCrossDeviceOrExternal: boolean('require_cross_device_or_external')
    .notNull()
    .default(false),
  requireNegativeOos: boolean('require_negative_oos').notNull().default(false),
  protocolSha256: text('protocol_sha256').notNull(),
  createdByUserId: text('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const modelEvaluations = pgTable('model_evaluations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  modelArtifactId: text('model_artifact_id')
    .notNull()
    .references(() => modelArtifacts.id, { onDelete: 'restrict' }),
  trainingRunId: text('training_run_id').references(() => trainingRuns.id, {
    onDelete: 'restrict'
  }),
  datasetVersionId: text('dataset_version_id').references(() => trainingDatasetVersions.id, {
    onDelete: 'restrict'
  }),
  evaluatedSplit: text('evaluated_split').notNull(),
  metricsJson: jsonb('metrics_json').$type<Record<string, unknown>>().notNull().default({}),
  confusionOrErrorJson: jsonb('confusion_or_error_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  latencyBenchmarkJson: jsonb('latency_benchmark_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  evaluationProtocolId: text('evaluation_protocol_id'),
  robustnessReportJson: jsonb('robustness_report_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  statisticalReportJson: jsonb('statistical_report_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  failureCasesJson: jsonb('failure_cases_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  qualificationVerdict: text('qualification_verdict').notNull().default('not_run'),
  isSyntheticOnly: boolean('is_synthetic_only').notNull().default(false),
  evaluatedByWorkerId: text('evaluated_by_worker_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const modelQualificationReports = pgTable('model_qualification_reports', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  modelArtifactId: text('model_artifact_id')
    .notNull()
    .references(() => modelArtifacts.id, { onDelete: 'restrict' }),
  modelSha256: text('model_sha256').notNull(),
  protocolId: text('protocol_id').references(() => modelEvaluationProtocols.id, {
    onDelete: 'restrict'
  }),
  protocolSha256: text('protocol_sha256').notNull(),
  datasetVersionId: text('dataset_version_id').references(() => trainingDatasetVersions.id, {
    onDelete: 'restrict'
  }),
  evaluationId: text('evaluation_id').references(() => modelEvaluations.id, {
    onDelete: 'restrict'
  }),
  evaluatedSplit: text('evaluated_split').notNull(),
  isSyntheticOnly: boolean('is_synthetic_only').notNull().default(false),
  acceptanceGatePassed: boolean('acceptance_gate_passed').notNull(),
  qualificationVerdict: text('qualification_verdict').notNull(),
  blockingReasonsJson: jsonb('blocking_reasons_json').$type<string[]>().notNull().default([]),
  statisticalReportJson: jsonb('statistical_report_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  robustnessReportJson: jsonb('robustness_report_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  failureCasesJson: jsonb('failure_cases_json')
    .$type<Array<Record<string, unknown>>>()
    .notNull()
    .default([]),
  modelCardSnapshotJson: jsonb('model_card_snapshot_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdByUserId: text('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const modelDeployments = pgTable('model_deployments', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'restrict' }),
  taskPackId: text('task_pack_id')
    .notNull()
    .references(() => taskPacks.id, { onDelete: 'restrict' }),
  taskPackVersionId: text('task_pack_version_id')
    .notNull()
    .references(() => taskPackVersions.id, { onDelete: 'restrict' }),
  taskPackManifestSha256: text('task_pack_manifest_sha256').notNull(),
  modelArtifactId: text('model_artifact_id')
    .notNull()
    .references(() => modelArtifacts.id, { onDelete: 'restrict' }),
  modelVersion: text('model_version').notNull(),
  modelSha256: text('model_sha256').notNull(),
  validatedInputSpecJson: jsonb('validated_input_spec_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  validatedOutputSpecJson: jsonb('validated_output_spec_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  compatibilityCheckJson: jsonb('compatibility_check_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  status: text('status').notNull().default('active'),
  previousDeploymentId: text('previous_deployment_id'),
  deployedByUserId: text('deployed_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  deployedAt: timestamp('deployed_at', { withTimezone: true }).notNull().defaultNow(),
  retiredAt: timestamp('retired_at', { withTimezone: true }),
  rationale: text('rationale').notNull()
});

export const modelDeploymentEvents = pgTable('model_deployment_events', {
  id: text('id').primaryKey(),
  deploymentId: text('deployment_id').references(() => modelDeployments.id, {
    onDelete: 'restrict'
  }),
  workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'restrict' }),
  eventType: text('event_type').notNull(),
  actorUserId: text('actor_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  fromModelArtifactId: text('from_model_artifact_id').references(() => modelArtifacts.id, {
    onDelete: 'restrict'
  }),
  toModelArtifactId: text('to_model_artifact_id').references(() => modelArtifacts.id, {
    onDelete: 'restrict'
  }),
  rationale: text('rationale').notNull(),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const liveSessions = pgTable('live_sessions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'restrict' }),
  deviceId: text('device_id').references(() => devices.id, { onDelete: 'restrict' }),
  createdByUserId: text('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  taskPackId: text('task_pack_id')
    .notNull()
    .references(() => taskPacks.id, { onDelete: 'restrict' }),
  taskPackVersion: text('task_pack_version').notNull(),
  taskPackManifestHash: text('task_pack_manifest_hash').notNull(),
  modelDeploymentId: text('model_deployment_id').references(() => modelDeployments.id, {
    onDelete: 'restrict'
  }),
  calibrationProfileId: text('calibration_profile_id').references(() => calibrationProfiles.id, {
    onDelete: 'restrict'
  }),
  processingLocation: text('processing_location').notNull().default('local_worker_python'),
  status: text('status').notNull().default('ready'),
  idempotencyKey: text('idempotency_key'),
  sourceLabel: text('source_label').notNull().default('Workstation Camera'),
  configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull().default({}),
  summaryJson: jsonb('summary_json').$type<Record<string, unknown>>().notNull().default({}),
  lastEventSeq: integer('last_event_seq').notNull().default(0),
  leaseToken: text('lease_token'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const liveSessionEvents = pgTable('live_session_events', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => liveSessions.id, { onDelete: 'cascade' }),
  eventSeq: integer('event_seq').notNull(),
  eventType: text('event_type').notNull(),
  severity: text('severity').notNull().default('info'),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow()
});

export const liveSessionSnapshots = pgTable('live_session_snapshots', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => liveSessions.id, { onDelete: 'restrict' }),
  mediaAssetId: text('media_asset_id')
    .notNull()
    .references(() => mediaAssets.id, { onDelete: 'restrict' }),
  frameSeq: integer('frame_seq').notNull().default(0),
  captureTsMs: doublePrecision('capture_ts_ms').notNull(),
  resultSnapshotJson: jsonb('result_snapshot_json')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdByUserId: text('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});
