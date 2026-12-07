import { Type, type Static } from '@sinclair/typebox';

export const ErrorDetailSchema = Type.Object({
  code: Type.String(),
  message: Type.String(),
  details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  request_id: Type.String()
});

export const ErrorEnvelopeSchema = Type.Object({
  error: ErrorDetailSchema
});

export type ErrorDetail = Static<typeof ErrorDetailSchema>;
export type ErrorEnvelope = Static<typeof ErrorEnvelopeSchema>;
