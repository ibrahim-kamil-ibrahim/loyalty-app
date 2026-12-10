/**
 * Keyset pagination (CLAUDE.md §API): `?cursor=<opaque>&limit=20` →
 * `{ data, nextCursor }`.
 *
 * The cursor carries the last row's `(createdAt, id)` because UUIDs are not
 * ordered: ordering by `createdAt desc, id desc` needs both to resume exactly.
 */

export type Page<T> = { data: T[]; nextCursor: string | null };

export type CursorPosition = { createdAt: Date; id: string };

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(
    JSON.stringify({ c: position.createdAt.toISOString(), i: position.id }),
  ).toString('base64url');
}

export function decodeCursor(cursor: string): CursorPosition {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      c?: unknown;
      i?: unknown;
    };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string') throw new Error('shape');
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) throw new Error('date');
    return { createdAt, id: parsed.i };
  } catch {
    throw new Error('INVALID_CURSOR');
  }
}

/**
 * Prisma `where` fragment resuming after `position` for
 * `orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]`.
 */
export function cursorWhere(position?: CursorPosition): Record<string, unknown> {
  if (!position) return {};
  return {
    OR: [
      { createdAt: { lt: position.createdAt } },
      { createdAt: position.createdAt, id: { lt: position.id } },
    ],
  };
}

/** Builds a page from `limit + 1` fetched rows (the extra row only signals "more"). */
export function toPage<T extends CursorPosition>(
  rows: T[],
  limit: number,
  map: (row: T) => unknown,
): Page<unknown> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);

  return {
    data: items.map(map),
    nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
  };
}

export function pageSize(limit?: number): number {
  if (!limit || limit < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(limit, MAX_PAGE_SIZE);
}
