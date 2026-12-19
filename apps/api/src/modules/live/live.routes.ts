import {
  CreateLiveSessionRequestSchema,
  CreateLiveSnapshotRequestSchema,
  ErrorEnvelopeSchema,
  LiveHeartbeatResponseSchema,
  type LiveResultEnvelopeV1Contract,
  LiveSessionEventListResponseSchema,
  type LiveSessionEventRecord,
  LiveSessionListResponseSchema,
  LiveSessionSchema,
  LiveSessionSnapshotResponseSchema,
  LiveStreamTicketResponseSchema,
  UpdateLiveSessionConfigRequestSchema
} from '@camera-intel/api-contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError } from '../../common/errors.js';
import { isOriginAllowedForLocalApp } from '../../common/origin.js';
import { getAuthContext } from '../auth/auth.plugin.js';
import { type AuthService, SESSION_COOKIE_NAME } from '../auth/auth.service.js';
import {
  LIVE_FRAME_MAX_PACKET_BYTES,
  LivePacketValidationError,
  decodeAndValidateBinaryLiveFrame
} from './live-frame-bridge.js';
import type { LiveActor, LiveSessionsService } from './live-sessions.service.js';

export interface LiveRoutesOptions {
  authService: AuthService;
  webOrigin: string;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireUserOrDeviceAuth: (request: FastifyRequest) => Promise<void>;
  liveSessionsService: LiveSessionsService;
}

function getLiveActor(request: FastifyRequest): LiveActor {
  if (request.deviceContext) {
    return {
      kind: 'device',
      deviceId: request.deviceContext.deviceId,
      workspaceId: request.deviceContext.workspaceId,
      userId: request.deviceContext.pairedByUserId
    };
  }
  const auth = getAuthContext(request);
  return { kind: 'user', userId: auth.user.id };
}

function toBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
  if (Array.isArray(raw)) return Buffer.concat(raw as Buffer[]);
  if (ArrayBuffer.isView(raw)) {
    return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return Buffer.alloc(0);
}

export const liveRoutes: FastifyPluginAsync<LiveRoutesOptions> = async (fastify, opts) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const svc = opts.liveSessionsService;

  const userOrDevicePreHandler = async (request: FastifyRequest) => {
    await opts.requireUserOrDeviceAuth(request);
  };

  app.post(
    '/api/v1/projects/:projectId/live-sessions',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        body: CreateLiveSessionRequestSchema,
        response: {
          200: LiveSessionSchema,
          201: LiveSessionSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const rawKey = request.headers['idempotency-key'];
      const idempotencyKey = typeof rawKey === 'string' ? rawKey : undefined;
      const { session, replayed } = await svc.createSession({
        projectId: request.params.projectId,
        actor: getLiveActor(request),
        idempotencyKey,
        body: request.body
      });
      reply.code(replayed ? 200 : 201);
      return session;
    }
  );

  app.get(
    '/api/v1/projects/:projectId/live-sessions',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      const sessions = await svc.listProjectSessions(
        request.params.projectId,
        getLiveActor(request)
      );
      return { sessions };
    }
  );

  app.get(
    '/api/v1/live-sessions/:sessionId',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.getSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/start',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.startSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/pause',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.pauseSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/resume',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.resumeSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/stop',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveSessionSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.stopSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/heartbeat',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveHeartbeatResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.heartbeatSession(request.params.sessionId, getLiveActor(request));
    }
  );

  app.patch(
    '/api/v1/live-sessions/:sessionId/config',
    {
      preHandler: opts.requireAuth,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        body: UpdateLiveSessionConfigRequestSchema,
        response: {
          200: LiveSessionSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema,
          422: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.updateConfig(request.params.sessionId, getLiveActor(request), request.body);
    }
  );

  app.get(
    '/api/v1/live-sessions/:sessionId/summary',
    {
      preHandler: opts.requireAuth,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: Type.Record(Type.String(), Type.Unknown()),
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.getSessionSummary(request.params.sessionId, getLiveActor(request));
    }
  );

  app.get(
    '/api/v1/live-sessions/:sessionId/events',
    {
      preHandler: opts.requireAuth,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          after_seq: Type.Optional(Type.Integer({ minimum: 0 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 }))
        }),
        response: {
          200: LiveSessionEventListResponseSchema,
          401: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.listSessionEvents(
        request.params.sessionId,
        getLiveActor(request),
        request.query.after_seq ?? 0,
        request.query.limit ?? 100
      );
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/stream-token',
    {
      preHandler: userOrDevicePreHandler,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        response: {
          200: LiveStreamTicketResponseSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema,
          409: ErrorEnvelopeSchema
        }
      }
    },
    async (request) => {
      return svc.issueStreamTicket(request.params.sessionId, getLiveActor(request));
    }
  );

  app.post(
    '/api/v1/live-sessions/:sessionId/snapshots',
    {
      preHandler: userOrDevicePreHandler,
      bodyLimit: 8 * 1024 * 1024,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        body: CreateLiveSnapshotRequestSchema,
        response: {
          201: LiveSessionSnapshotResponseSchema,
          400: ErrorEnvelopeSchema,
          401: ErrorEnvelopeSchema,
          403: ErrorEnvelopeSchema,
          404: ErrorEnvelopeSchema
        }
      }
    },
    async (request, reply) => {
      const res = await svc.promoteSnapshot(
        request.params.sessionId,
        getLiveActor(request),
        request.body
      );
      reply.code(201);
      return res;
    }
  );

  async function resolveWsActor(
    request: FastifyRequest,
    sessionId: string,
    ticket?: string
  ): Promise<{ actor: LiveActor; deviceId: string | null } | null> {
    if (ticket) {
      const claims = svc.verifyStreamTicket(ticket, sessionId);
      if (!claims) return null;
      if (claims.did) {
        const active = await svc.isDeviceActive(claims.did);
        if (!active) {
          throw new AppError(4003, 'DEVICE_REVOKED', 'Paired device was revoked');
        }
      }
      if (claims.ak === 'device' && claims.did) {
        return {
          actor: {
            kind: 'device',
            deviceId: claims.did,
            workspaceId: claims.wid,
            userId: claims.uid
          },
          deviceId: claims.did
        };
      }
      return { actor: { kind: 'user', userId: claims.uid }, deviceId: claims.did };
    }

    const rawCookie = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawCookie) return null;
    const auth = await opts.authService.resolveSession(rawCookie);
    if (!auth) return null;
    return { actor: { kind: 'user', userId: auth.user.id }, deviceId: null };
  }

  app.get(
    '/api/v1/live-sessions/:sessionId/events/ws',
    {
      websocket: true,
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          after_seq: Type.Optional(Type.Integer({ minimum: 0 })),
          ticket: Type.Optional(Type.String({ minLength: 1 }))
        })
      }
    },
    async (socket, request) => {
      const originHeader =
        typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      const forwardedHost =
        typeof request.headers['x-forwarded-host'] === 'string'
          ? request.headers['x-forwarded-host']
          : undefined;
      if (
        !isOriginAllowedForLocalApp(
          originHeader,
          opts.webOrigin,
          request.headers.host,
          forwardedHost
        )
      ) {
        socket.close(1008, 'Origin rejected');
        return;
      }

      let resolved: { actor: LiveActor; deviceId: string | null } | null;
      try {
        resolved = await resolveWsActor(request, request.params.sessionId, request.query.ticket);
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 4003) {
          socket.close(4003, 'DEVICE_REVOKED');
          return;
        }
        socket.close(1008, 'Authentication error');
        return;
      }

      if (!resolved) {
        socket.close(1008, 'Authentication required');
        return;
      }

      let session: Awaited<ReturnType<typeof svc.getSession>>;
      try {
        session = await svc.getSession(request.params.sessionId, resolved.actor);
      } catch {
        socket.close(1008, 'Session access denied');
        return;
      }

      const afterSeq = request.query.after_seq ?? 0;
      const dbHistory = await svc.listSessionEvents(session.id, resolved.actor, afterSeq, 200);
      const hubHistory = svc.liveHub.getSince(session.workspace_id, session.id, afterSeq);
      const mergedBySeq = new Map<number, LiveSessionEventRecord>();
      for (const evt of dbHistory.events) {
        mergedBySeq.set(evt.event_seq, evt);
      }
      for (const evt of hubHistory) {
        if (evt.event_seq > afterSeq) {
          mergedBySeq.set(evt.event_seq, evt);
        }
      }
      const ordered = Array.from(mergedBySeq.values()).sort((a, b) => a.event_seq - b.event_seq);
      for (const evt of ordered) {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      }

      const unsubHub = svc.liveHub.subscribe(session.workspace_id, session.id, (evt) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(evt));
        }
      });
      const unregisterSocket = svc.liveHub.registerSocket({
        socket,
        sessionId: session.id,
        workspaceId: session.workspace_id,
        deviceId: resolved.deviceId ?? session.device_id
      });

      const cleanup = () => {
        unsubHub();
        unregisterSocket();
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    }
  );

  app.get(
    '/api/v1/live-sessions/:sessionId/media/ws',
    {
      websocket: true,
      schema: {
        params: Type.Object({ sessionId: Type.String({ minLength: 1 }) }),
        querystring: Type.Object({
          ticket: Type.Optional(Type.String({ minLength: 1 }))
        })
      }
    },
    async (socket, request) => {
      // Attach message listener synchronously before async DB/auth awaits so early frames
      // arriving immediately after upgrade (including oversize frames) are never missed.
      let closed = false;
      const preReadyState: { frame: { raw: unknown; isBinary: boolean } | null } = { frame: null };
      const readyState: { onMessage: ((raw: unknown, isBinary: boolean) => void) | null } = {
        onMessage: null
      };

      socket.on('message', (raw: unknown, isBinary: boolean) => {
        if (closed) return;
        if (readyState.onMessage) {
          readyState.onMessage(raw, isBinary);
          return;
        }
        preReadyState.frame = { raw, isBinary };
      });

      const originHeader =
        typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      const forwardedHost =
        typeof request.headers['x-forwarded-host'] === 'string'
          ? request.headers['x-forwarded-host']
          : undefined;
      if (
        !isOriginAllowedForLocalApp(
          originHeader,
          opts.webOrigin,
          request.headers.host,
          forwardedHost
        )
      ) {
        closed = true;
        preReadyState.frame = null;
        socket.close(1008, 'Origin rejected');
        return;
      }

      let resolved: { actor: LiveActor; deviceId: string | null } | null;
      try {
        resolved = await resolveWsActor(request, request.params.sessionId, request.query.ticket);
      } catch (err) {
        closed = true;
        preReadyState.frame = null;
        if (err instanceof AppError && err.statusCode === 4003) {
          socket.close(4003, 'DEVICE_REVOKED');
          return;
        }
        socket.close(1008, 'Authentication error');
        return;
      }
      if (!resolved) {
        closed = true;
        preReadyState.frame = null;
        socket.close(1008, 'Authentication required');
        return;
      }

      let session: Awaited<ReturnType<typeof svc.getSession>>;
      try {
        session = await svc.getSession(request.params.sessionId, resolved.actor);
      } catch {
        closed = true;
        preReadyState.frame = null;
        socket.close(1008, 'Session access denied');
        return;
      }

      if (session.status !== 'running' && session.status !== 'degraded') {
        closed = true;
        preReadyState.frame = null;
        socket.close(4009, 'SESSION_NOT_ACTIVE');
        return;
      }

      const effectiveDeviceId = resolved.deviceId ?? session.device_id;
      const unregisterSocket = svc.liveHub.registerSocket({
        socket,
        sessionId: session.id,
        workspaceId: session.workspace_id,
        deviceId: effectiveDeviceId
      });

      let verifiedCal = await svc.resolveVerifiedCalibration(
        session.calibration_profile_id,
        session.workspace_id
      );
      let lastCalCheckMs = Date.now();

      let inFlight = false;
      let waitingPacket: Buffer | null = null;
      let droppedSuperseded = 0;
      let consecutiveBadPackets = 0;
      let transientSeq = 0;

      const sendAck = (seq: number, accepted: boolean) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(
            JSON.stringify({
              type: 'frame_ack',
              seq,
              accepted,
              dropped_superseded: droppedSuperseded,
              worker_queue_depth: waitingPacket ? 1 : 0,
              server_rx_ms: Date.now()
            })
          );
        }
      };

      const drainLoop = async () => {
        if (inFlight || closed) return;
        const packet = waitingPacket;
        if (!packet) return;
        waitingPacket = null;
        inFlight = true;

        try {
          if (effectiveDeviceId && !(await svc.isDeviceActive(effectiveDeviceId))) {
            socket.close(4003, 'DEVICE_REVOKED');
            return;
          }
          if (session.calibration_profile_id && Date.now() - lastCalCheckMs > 10_000) {
            verifiedCal = await svc.resolveVerifiedCalibration(
              session.calibration_profile_id,
              session.workspace_id
            );
            lastCalCheckMs = Date.now();
          }

          const decoded = decodeAndValidateBinaryLiveFrame(packet);
          consecutiveBadPackets = 0;
          sendAck(decoded.header.seq, true);

          if (!svc.frameProcessor) {
            return;
          }

          const cfgParams =
            typeof session.config.parameters === 'object' && session.config.parameters !== null
              ? (session.config.parameters as Record<string, unknown>)
              : {};
          const existingTracking =
            typeof cfgParams.live_tracking === 'object' && cfgParams.live_tracking !== null
              ? (cfgParams.live_tracking as Record<string, unknown>)
              : {};
          const mergedParams: Record<string, unknown> = {
            ...cfgParams,
            dropped_superseded: droppedSuperseded,
            ...(typeof session.config.counting_semantics === 'string'
              ? {
                  live_tracking: {
                    ...existingTracking,
                    counting_semantics: session.config.counting_semantics
                  }
                }
              : {})
          };

          const result: LiveResultEnvelopeV1Contract = await svc.frameProcessor.processFrame({
            header: {
              ...decoded.header,
              session_id: session.id,
              task_pack_id: session.task_pack_id,
              task_pack_version: session.task_pack_version,
              calibration_profile_id: verifiedCal ? session.calibration_profile_id : null
            },
            frameBytes: decoded.frameBytes,
            parameters: mergedParams,
            calibration: verifiedCal
          });

          transientSeq += 1;
          svc.liveHub.publish(session.workspace_id, session.id, {
            id: `lrt_${session.id}_${result.frame_seq}_${transientSeq}`,
            session_id: session.id,
            event_seq: Math.max(100_000, session.last_event_seq) + transientSeq,
            event_type: 'live.frame_result',
            severity: result.abstained ? 'warning' : 'info',
            payload: result as unknown as Record<string, unknown>,
            occurred_at: new Date().toISOString()
          });

          const rawMilestones = (
            result as unknown as {
              milestone_events?: Array<{
                kind: string;
                severity: 'info' | 'success' | 'warning' | 'danger';
                title: string;
                detail: string;
                ts_ms: number;
              }>;
            }
          ).milestone_events;
          const milestones = Array.isArray(rawMilestones) ? rawMilestones : [];

          const latestSummary = {
            last_frame_seq: result.frame_seq,
            coordinate_space: result.coordinate_space,
            ...(result.session_aggregate ?? {})
          };
          svc.recordLatestStreamSummary(session.id, latestSummary);

          if (milestones.length > 0 || result.frame_seq === 1 || result.frame_seq % 10 === 0) {
            await svc.persistStreamOutcome({
              sessionId: session.id,
              workspaceId: session.workspace_id,
              summaryUpdate: latestSummary,
              milestoneEvents: milestones
            });
          }
        } catch (err) {
          if (err instanceof LivePacketValidationError) {
            consecutiveBadPackets += 1;
            sendAck(0, false);
            if (err.closeCode === 1009 || consecutiveBadPackets >= 10) {
              socket.close(err.closeCode, err.errorCode);
              return;
            }
          } else {
            sendAck(0, false);
          }
        } finally {
          inFlight = false;
          if (!closed && waitingPacket) {
            void drainLoop();
          }
        }
      };

      readyState.onMessage = (raw: unknown, isBinary: boolean) => {
        if (!isBinary) {
          consecutiveBadPackets += 1;
          if (consecutiveBadPackets >= 10) {
            socket.close(1008, 'BINARY_FRAMES_REQUIRED');
          }
          return;
        }
        const packet = toBuffer(raw);
        if (packet.byteLength > LIVE_FRAME_MAX_PACKET_BYTES) {
          socket.close(1009, 'FRAME_PACKET_TOO_LARGE');
          return;
        }
        if (waitingPacket !== null) {
          droppedSuperseded += 1;
        }
        waitingPacket = packet;
        void drainLoop();
      };
      if (preReadyState.frame !== null) {
        const queued = preReadyState.frame;
        preReadyState.frame = null;
        readyState.onMessage(queued.raw, queued.isBinary);
      }

      const cleanup = () => {
        closed = true;
        preReadyState.frame = null;
        waitingPacket = null;
        unregisterSocket();
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    }
  );
};
