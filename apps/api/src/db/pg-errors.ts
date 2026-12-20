/**
 * Safely extract a PostgreSQL SQLSTATE error code from direct `pg` errors
 * or wrapped ORM errors (e.g. `drizzle-orm@0.45.x` `DrizzleQueryError.cause`).
 */
export function getPgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const rec = current as { code?: unknown; cause?: unknown };
    if (typeof rec.code === 'string' && rec.code.length > 0) {
      return rec.code;
    }
    current = rec.cause;
  }
  return undefined;
}
