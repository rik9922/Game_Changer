import crypto from 'node:crypto';
import {
  type CorrectionType,
  CreateResultCorrectionRequestSchema,
  ErrorEnvelopeSchema,
  ResultCorrectionListResponseSchema,
  ResultCorrectionSchema,
  type WorkspaceRole
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { analysisResults, auditEvents, memberships, resultCorrections } from '../../db/schema.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';

export interface CorrectionsRoutesOptions {
  db: AppDb;
  requireAuth: (request: FastifyRequest) => Promise<void>;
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

function serializeCorrection(row: typeof resultCorrections.$inferSelect) {
  return {
    id: row.id,
    result_id: row.resultId,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    author_user_id: row.authorUserId,
    correction_type: row.correctionType as CorrectionType,
    target_instance_id: row.targetInstanceId,
    original_label: row.originalLabel,
    corrected_label: row.correctedLabel,
    count_delta: row.countDelta,
    foreign_count_delta: row.foreignCountDelta,
    geometry: row.geometryJson,
    rationale: row.rationale,
    created_at: row.createdAt.toISOString()
  };
}

export const correctionsRoutes: FastifyPluginAsync<CorrectionsRoutesOptions> = async (
  fastify,
  opts
) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.post(
    '/api/v1/analysis-results/:resultId/corrections',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        body: CreateResultCorrectionRequestSchema,
        response: {
          201: ResultCorrectionSchema,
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
        throw new AppError(403, 'FORBIDDEN', 'Viewers cannot submit human corrections');
      }

      const correctionId = `corr_${crypto.randomUUID()}`;
      const [inserted] = await opts.db.transaction(async (tx) => {
        const res = await tx
          .insert(resultCorrections)
          .values({
            id: correctionId,
            resultId: result.id,
            workspaceId: result.workspaceId,
            projectId: result.projectId,
            authorUserId: auth.user.id,
            correctionType: request.body.correction_type,
            targetInstanceId: request.body.target_instance_id ?? null,
            originalLabel: request.body.original_label ?? null,
            correctedLabel: request.body.corrected_label ?? null,
            countDelta: request.body.count_delta ?? 0,
            foreignCountDelta: request.body.foreign_count_delta ?? 0,
            geometryJson: request.body.geometry ?? {},
            rationale: request.body.rationale.trim()
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: result.workspaceId,
          actorUserId: auth.user.id,
          action: 'analysis_result.correction.created',
          resourceType: 'result_correction',
          resourceId: correctionId,
          detailsJson: {
            result_id: result.id,
            correction_type: request.body.correction_type,
            count_delta: request.body.count_delta ?? 0,
            foreign_count_delta: request.body.foreign_count_delta ?? 0
          }
        });

        return res;
      });

      return reply.code(201).send(serializeCorrection(inserted!));
    }
  );

  app.get(
    '/api/v1/analysis-results/:resultId/corrections',
    {
      preHandler: opts.requireAuth,
      schema: {
        params: Type.Object({ resultId: Type.String({ minLength: 1 }) }),
        response: {
          200: ResultCorrectionListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const auth = getAuthContext(request);
      const { result } = await requireResultMembership(
        opts.db,
        request.params.resultId,
        auth.user.id
      );

      const rows = await opts.db
        .select()
        .from(resultCorrections)
        .where(eq(resultCorrections.resultId, result.id))
        .orderBy(asc(resultCorrections.createdAt));

      let netCountDelta = 0;
      let netForeignCountDelta = 0;
      for (const r of rows) {
        netCountDelta += r.countDelta;
        netForeignCountDelta += r.foreignCountDelta;
      }

      return {
        corrections: rows.map(serializeCorrection),
        net_count_delta: netCountDelta,
        net_foreign_count_delta: netForeignCountDelta,
        original_result_immutable: true as const
      };
    }
  );
};
