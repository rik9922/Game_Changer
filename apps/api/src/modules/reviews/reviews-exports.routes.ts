import crypto from 'node:crypto';
import {
  AnnotationListResponseSchema,
  AnnotationRecordSchema,
  CreateAnnotationRequestSchema,
  CreateExportRequestSchema,
  CreateReviewRequestSchema,
  ErrorEnvelopeSchema,
  ExportArtifactListResponseSchema,
  ExportArtifactSchema,
  PatchAnnotationRequestSchema,
  ResultComparisonResponseSchema,
  ResultProvenanceManifestSchema,
  ReviewListResponseSchema,
  ReviewRecordSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, asc, desc, eq, max } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  analysisResults,
  annotations,
  auditEvents,
  exportArtifacts,
  mediaAssets,
  memberships,
  projects,
  reviewRecords
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import type { CollaborationHub } from '../collaboration/collaboration.hub.js';
import { canCreateProject, canManageMembers } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import {
  buildResultProvenance,
  compareProjectResults,
  renderExportDocumentAsync,
  serializeAnnotationRow,
  serializeReviewRow
} from './provenance.service.js';

export interface ReviewsExportsRoutesOptions {
  db: AppDb;
  mediaStorage: MediaStorageAdapter;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  collabHub?: CollaborationHub;
}

async function requireResultMembership(
  db: AppDb,
  resultId: string,
  userId: string
): Promise<{ result: typeof analysisResults.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      result: analysisResults,
      role: memberships.role
    })
    .from(analysisResults)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, analysisResults.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(analysisResults.id, resultId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Analysis result not found');
  }
  return { result: row.result, role: normalizeRole(row.role) };
}

async function requireProjectMembership(
  db: AppDb,
  projectId: string,
  userId: string
): Promise<{ project: typeof projects.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      project: projects,
      role: memberships.role
    })
    .from(projects)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, projects.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(projects.id, projectId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
  }
  return { project: row.project, role: normalizeRole(row.role) };
}

async function requireExportMembership(
  db: AppDb,
  exportId: string,
  userId: string
): Promise<{ artifact: typeof exportArtifacts.$inferSelect; role: WorkspaceRole }> {
  const rows = await db
    .select({
      artifact: exportArtifacts,
      role: memberships.role
    })
    .from(exportArtifacts)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, exportArtifacts.workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, 'active')
      )
    )
    .where(eq(exportArtifacts.id, exportId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Export artifact not found');
  }
  return { artifact: row.artifact, role: normalizeRole(row.role) };
}

function serializeExportRow(row: typeof exportArtifacts.$inferSelect) {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    result_id: row.resultId,
    requested_by_user_id: row.requestedByUserId,
    format: row.format as 'json' | 'csv' | 'html' | 'pdf' | 'overlay_png',
    redacted: row.redacted,
    mime_type: row.mimeType,
    byte_size: Number(row.byteSize),
    sha256: row.sha256,
    manifest: row.manifestJson,
    download_path: `/api/v1/exports/${row.id}/download`,
    created_at: row.createdAt.toISOString()
  };
}

export const reviewsExportsRoutes: FastifyPluginAsync<ReviewsExportsRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/results/:resultId/annotations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        body: CreateAnnotationRequestSchema,
        response: {
          201: AnnotationRecordSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result, role } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions to add annotations');
      }

      if (request.body.media_asset_id) {
        const assetRows = await opts.db
          .select({ id: mediaAssets.id })
          .from(mediaAssets)
          .where(
            and(
              eq(mediaAssets.id, request.body.media_asset_id),
              eq(mediaAssets.workspaceId, result.workspaceId),
              eq(mediaAssets.projectId, result.projectId)
            )
          )
          .limit(1);
        if (!assetRows[0]) {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Media asset not found in project');
        }
      }

      const annotationId = `ann_${crypto.randomUUID()}`;
      const [inserted] = await opts.db
        .insert(annotations)
        .values({
          id: annotationId,
          resultId: result.id,
          workspaceId: result.workspaceId,
          projectId: result.projectId,
          mediaAssetId: request.body.media_asset_id ?? null,
          authorUserId: auth.user.id,
          kind: request.body.kind,
          body: request.body.body.trim(),
          geometryJson: request.body.geometry ?? {},
          status: 'open',
          revision: 1
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to insert annotation');
      }

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: result.workspaceId,
        actorUserId: auth.user.id,
        action: 'annotation.created',
        resourceType: 'annotation',
        resourceId: inserted.id,
        detailsJson: {
          result_id: result.id,
          kind: inserted.kind
        }
      });

      const serialized = serializeAnnotationRow(inserted);
      opts.collabHub?.publish(result.workspaceId, 'annotation.created', inserted.id, auth.user.id, {
        result_id: result.id,
        annotation: serialized
      });

      return reply.code(201).send(serialized);
    }
  );

  app.get(
    '/api/v1/results/:resultId/annotations',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: AnnotationListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );
      const rows = await opts.db
        .select()
        .from(annotations)
        .where(eq(annotations.resultId, result.id))
        .orderBy(asc(annotations.createdAt));

      return reply.send({
        annotations: rows.map(serializeAnnotationRow)
      });
    }
  );

  app.patch(
    '/api/v1/annotations/:annotationId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ annotationId: Type.String({ minLength: 1 }) }),
        body: PatchAnnotationRequestSchema,
        response: {
          200: AnnotationRecordSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const rows = await opts.db
        .select({
          annotation: annotations,
          role: memberships.role
        })
        .from(annotations)
        .innerJoin(
          memberships,
          and(
            eq(memberships.workspaceId, annotations.workspaceId),
            eq(memberships.userId, auth.user.id),
            eq(memberships.status, 'active')
          )
        )
        .where(eq(annotations.id, request.params.annotationId))
        .limit(1);

      const found = rows[0];
      if (!found) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Annotation not found');
      }

      if (!canCreateProject(normalizeRole(found.role))) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions to edit annotations');
      }

      const now = new Date();
      const nextStatus = request.body.status ?? found.annotation.status;
      const resolvedBy =
        nextStatus === 'resolved' ? (found.annotation.resolvedByUserId ?? auth.user.id) : null;
      const resolvedAt = nextStatus === 'resolved' ? (found.annotation.resolvedAt ?? now) : null;

      const updated = await opts.db
        .update(annotations)
        .set({
          body: request.body.body !== undefined ? request.body.body.trim() : found.annotation.body,
          status: nextStatus,
          geometryJson: request.body.geometry ?? found.annotation.geometryJson,
          resolvedByUserId: resolvedBy,
          resolvedAt,
          revision: found.annotation.revision + 1,
          updatedAt: now
        })
        .where(
          and(
            eq(annotations.id, found.annotation.id),
            eq(annotations.revision, request.body.expected_revision)
          )
        )
        .returning();

      const saved = updated[0];
      if (!saved) {
        throw new AppError(
          409,
          'REVISION_CONFLICT',
          'Annotation was updated concurrently; refresh before retrying'
        );
      }

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: saved.workspaceId,
        actorUserId: auth.user.id,
        action: 'annotation.updated',
        resourceType: 'annotation',
        resourceId: saved.id,
        detailsJson: {
          status: saved.status,
          revision: saved.revision
        }
      });

      const serialized = serializeAnnotationRow(saved);
      opts.collabHub?.publish(saved.workspaceId, 'annotation.updated', saved.id, auth.user.id, {
        result_id: saved.resultId,
        annotation: serialized
      });

      return reply.send(serialized);
    }
  );

  app.post(
    '/api/v1/results/:resultId/reviews',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        body: CreateReviewRequestSchema,
        response: {
          201: ReviewRecordSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result, role } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      if (!canManageMembers(role)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only workspace owners and admins can record official review decisions'
        );
      }

      const bundle = await buildResultProvenance(opts.db, opts.mediaStorage, result.id, true);
      const [maxRow] = await opts.db
        .select({ maxRevision: max(reviewRecords.revision) })
        .from(reviewRecords)
        .where(eq(reviewRecords.resultId, result.id));
      const nextRevision = (maxRow?.maxRevision ?? 0) + 1;

      const [inserted] = await opts.db
        .insert(reviewRecords)
        .values({
          id: `rev_${crypto.randomUUID()}`,
          resultId: result.id,
          workspaceId: result.workspaceId,
          projectId: result.projectId,
          reviewerUserId: auth.user.id,
          decision: request.body.decision,
          rationale: request.body.rationale.trim(),
          evidenceRefsJson: request.body.evidence_refs ?? [],
          provenanceSnapshotSha256: bundle.manifest.provenance_sha256,
          revision: nextRevision
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to record review');
      }

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: result.workspaceId,
        actorUserId: auth.user.id,
        action: 'review.recorded',
        resourceType: 'review_record',
        resourceId: inserted.id,
        detailsJson: {
          result_id: result.id,
          decision: inserted.decision,
          revision: inserted.revision,
          provenance_snapshot_sha256: inserted.provenanceSnapshotSha256
        }
      });

      const serializedReview = serializeReviewRow(inserted);
      opts.collabHub?.publish(result.workspaceId, 'review.recorded', inserted.id, auth.user.id, {
        result_id: result.id,
        decision: inserted.decision,
        revision: inserted.revision
      });

      return reply.code(201).send(serializedReview);
    }
  );

  app.get(
    '/api/v1/results/:resultId/reviews',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: ReviewListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      const rows = await opts.db
        .select()
        .from(reviewRecords)
        .where(eq(reviewRecords.resultId, result.id))
        .orderBy(desc(reviewRecords.revision));

      const reviews = rows.map(serializeReviewRow);
      const latestDecision = reviews[0]?.decision ?? null;
      return reply.send({
        reviews,
        latest_decision: latestDecision,
        official_status: latestDecision ?? 'pending_review'
      });
    }
  );

  app.get(
    '/api/v1/results/:resultId/provenance',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          redact: Type.Optional(Type.Union([Type.Literal('true'), Type.Literal('false')]))
        }),
        response: {
          200: ResultProvenanceManifestSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );
      const redact = request.query.redact !== 'false';
      const bundle = await buildResultProvenance(opts.db, opts.mediaStorage, result.id, redact);
      return reply.send(bundle.manifest);
    }
  );

  app.get(
    '/api/v1/projects/:projectId/results/compare',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          leftId: Type.String({ minLength: 1 }),
          rightId: Type.String({ minLength: 1 })
        }),
        response: {
          200: ResultComparisonResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      await requireProjectMembership(opts.db, request.params.projectId, auth.user.id);
      const comparison = await compareProjectResults(
        opts.db,
        request.params.projectId,
        request.query.leftId,
        request.query.rightId
      );
      return reply.send(comparison);
    }
  );

  app.post(
    '/api/v1/exports',
    {
      preHandler: opts.requireAuth,
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' }
      },
      schema: {
        body: CreateExportRequestSchema,
        response: {
          201: ExportArtifactSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result, role } = await requireResultMembership(
        opts.db,
        request.body.result_id,
        auth.user.id
      );

      if (!canCreateProject(role)) {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions to generate exports');
      }

      const redact = request.body.redact_sensitive_metadata ?? true;
      const includeAnnotations = request.body.include_annotations ?? true;
      const includeCorrections = request.body.include_corrections ?? true;
      const includeReviews = request.body.include_reviews ?? true;

      const bundle = await buildResultProvenance(opts.db, opts.mediaStorage, result.id, redact);
      let primaryImagePath: string | null = null;
      if (bundle.primaryImageStorageKey) {
        try {
          const exists = await opts.mediaStorage.exists(bundle.primaryImageStorageKey);
          if (exists) {
            primaryImagePath = opts.mediaStorage.resolveAbsolutePath(bundle.primaryImageStorageKey);
          }
        } catch {
          primaryImagePath = null;
        }
      }
      const rendered = await renderExportDocumentAsync({
        format: request.body.format,
        manifest: bundle.manifest,
        resultPayload: bundle.resultRow.payloadJson,
        resultQuality: bundle.resultRow.qualityJson,
        resultLimitations: bundle.resultRow.limitationsJson,
        annotations: bundle.annotationsList,
        corrections: bundle.correctionsList,
        reviews: bundle.reviewsList,
        measurements: bundle.measurementsList,
        includeAnnotations,
        includeCorrections,
        includeReviews,
        primaryImagePath
      });

      const exportId = `exp_${crypto.randomUUID()}`;
      const storageKey = opts.mediaStorage.buildExportKey(exportId, request.body.format);
      await opts.mediaStorage.ensureLayout();
      const stored = await opts.mediaStorage.writeExportAtomic(storageKey, rendered.buffer);

      const [inserted] = await opts.db
        .insert(exportArtifacts)
        .values({
          id: exportId,
          workspaceId: result.workspaceId,
          projectId: result.projectId,
          resultId: result.id,
          requestedByUserId: auth.user.id,
          format: request.body.format,
          redacted: redact,
          storageKey: stored.storageKey,
          mimeType: rendered.mimeType,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          manifestJson: bundle.manifest as unknown as Record<string, unknown>
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to record export artifact');
      }

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: result.workspaceId,
        actorUserId: auth.user.id,
        action: 'export.generated',
        resourceType: 'export_artifact',
        resourceId: inserted.id,
        detailsJson: {
          result_id: result.id,
          format: inserted.format,
          redacted: inserted.redacted,
          sha256: inserted.sha256,
          provenance_sha256: bundle.manifest.provenance_sha256
        }
      });

      return reply.code(201).send(serializeExportRow(inserted));
    }
  );

  app.get(
    '/api/v1/results/:resultId/exports',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: ExportArtifactListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      const rows = await opts.db
        .select()
        .from(exportArtifacts)
        .where(eq(exportArtifacts.resultId, result.id))
        .orderBy(desc(exportArtifacts.createdAt));

      return reply.send({
        exports: rows.map(serializeExportRow)
      });
    }
  );

  app.get(
    '/api/v1/exports/:exportId',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ exportId: Type.String({ minLength: 1 }) }),
        response: {
          200: ExportArtifactSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { artifact } = await requireExportMembership(
        opts.db,
        request.params.exportId,
        auth.user.id
      );
      return reply.send(serializeExportRow(artifact));
    }
  );

  app.get(
    '/api/v1/exports/:exportId/download',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ exportId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Unknown(),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const auth = getAuthContext(request);
      const { artifact } = await requireExportMembership(
        opts.db,
        request.params.exportId,
        auth.user.id
      );

      const exists = await opts.mediaStorage.exists(artifact.storageKey);
      if (!exists) {
        throw new AppError(
          409,
          'EXPORT_INTEGRITY_ERROR',
          'Export artifact file is missing from storage'
        );
      }

      const liveHash = await opts.mediaStorage.hashStoredFile(artifact.storageKey);
      if (liveHash.sha256 !== artifact.sha256) {
        throw new AppError(
          409,
          'EXPORT_INTEGRITY_ERROR',
          'Export artifact failed SHA-256 integrity verification'
        );
      }

      const buffer = await opts.mediaStorage.read(artifact.storageKey);

      await opts.db.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: artifact.workspaceId,
        actorUserId: auth.user.id,
        action: 'export.downloaded',
        resourceType: 'export_artifact',
        resourceId: artifact.id,
        detailsJson: {
          result_id: artifact.resultId,
          sha256: artifact.sha256
        }
      });

      const ext = artifact.format === 'overlay_png' ? 'overlay.png' : artifact.format;
      const filename = `${artifact.id}.${ext}`;
      reply
        .header('Content-Type', artifact.mimeType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Export-Sha256', artifact.sha256)
        .header('Cache-Control', 'no-store');

      if (artifact.format === 'html') {
        reply.header(
          'Content-Security-Policy',
          "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"
        );
      }

      return reply.send(buffer);
    }
  );
};
