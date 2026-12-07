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

export type LoginRequest = Static<typeof LoginRequestSchema>;
export type AuthUser = Static<typeof AuthUserSchema>;
export type SessionResponse = Static<typeof SessionResponseSchema>;
export type MeResponse = Static<typeof MeResponseSchema>;
