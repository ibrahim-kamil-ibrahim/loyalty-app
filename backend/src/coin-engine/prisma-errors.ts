/** Narrow helpers around Prisma's error codes (works with the pg adapter). */

export function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

/** P2002: unique constraint violated. */
export function isUniqueViolation(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2002';
}

/** P2003: foreign-key constraint violated. */
export function isForeignKeyViolation(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2003';
}

/** Which unique constraint failed, e.g. ['business_id', 'idempotency_key']. */
export function uniqueViolationTarget(error: unknown): string[] {
  if (typeof error !== 'object' || error === null || !('meta' in error)) return [];
  const meta = (error as { meta?: { target?: unknown } }).meta;
  const target = meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  return [];
}

/** P2034: transaction failed due to a write conflict / serialization failure. */
export function isSerializationFailure(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2034';
}
