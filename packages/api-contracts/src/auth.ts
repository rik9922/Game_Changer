import { type Static, Type } from '@sinclair/typebox';

export const LoginRequestSchema = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 254 }),
  password: Type.String({ minLength: 8, maxLength: 256 })
});

export const AuthUserSchema = Type.Object({
  id: Type.String(),
  email: Type.String(),
  display_name: Type.String(),
  status: Type.String()
});

export const SessionResponseSchema = Type.Object({
  user: AuthUserSchema,
  csrf_token: Type.String()
});

export const MeResponseSchema = SessionResponseSchema;

export const AuthStatusResponseSchema = Type.Object({
  authenticated: Type.Boolean(),
  user: Type.Union([AuthUserSchema, Type.Null()]),
  csrf_token: Type.Union([Type.String(), Type.Null()])
});

export const SetupStatusResponseSchema = Type.Object({
  needs_setup: Type.Boolean(),
  node_env: Type.String()
});

export const BootstrapFirstOwnerRequestSchema = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 254 }),
  display_name: Type.String({ minLength: 2, maxLength: 100 }),
  password: Type.String({ minLength: 8, maxLength: 256 }),
  workspace_name: Type.Optional(Type.String({ minLength: 2, maxLength: 100 }))
});

export const ActiveSessionSummarySchema = Type.Object({
  id: Type.String(),
  created_at: Type.String(),
  expires_at: Type.String(),
  last_seen_at: Type.String(),
  current: Type.Boolean()
});

export const SessionListResponseSchema = Type.Object({
  sessions: Type.Array(ActiveSessionSummarySchema)
});

export type LoginRequest = Static<typeof LoginRequestSchema>;
export type AuthUser = Static<typeof AuthUserSchema>;
export type SessionResponse = Static<typeof SessionResponseSchema>;
export type MeResponse = Static<typeof MeResponseSchema>;
export type AuthStatusResponse = Static<typeof AuthStatusResponseSchema>;
export type SetupStatusResponse = Static<typeof SetupStatusResponseSchema>;
export type BootstrapFirstOwnerRequest = Static<typeof BootstrapFirstOwnerRequestSchema>;
export type ActiveSessionSummary = Static<typeof ActiveSessionSummarySchema>;
export type SessionListResponse = Static<typeof SessionListResponseSchema>;
