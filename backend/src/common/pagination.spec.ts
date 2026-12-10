import {
  cursorWhere,
  decodeCursor,
  encodeCursor,
  pageSize,
  toPage,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from './pagination.js';

const position = { createdAt: new Date('2026-12-10T05:00:00.000Z'), id: 'row-2' };

describe('keyset pagination', () => {
  it('round-trips a cursor', () => {
    const decoded = decodeCursor(encodeCursor(position));

    expect(decoded.id).toBe('row-2');
    expect(decoded.createdAt.toISOString()).toBe('2026-12-10T05:00:00.000Z');
  });

  it('round-trips a cursor through a URL query string unchanged', () => {
    const cursor = encodeCursor(position);
    const fromUrl = new URL(`http://x/?cursor=${cursor}`).searchParams.get('cursor')!;

    expect(decodeCursor(fromUrl)).toEqual(position);
  });

  it('rejects malformed cursors', () => {
    expect(() => decodeCursor('not-a-cursor')).toThrow('INVALID_CURSOR');
    expect(() =>
      decodeCursor(Buffer.from(JSON.stringify({ c: 'nope', i: 'x' })).toString('base64url')),
    ).toThrow('INVALID_CURSOR');
  });

  it('builds the descending keyset where-clause', () => {
    expect(cursorWhere()).toEqual({});
    expect(cursorWhere(position)).toEqual({
      OR: [
        { createdAt: { lt: position.createdAt } },
        { createdAt: position.createdAt, id: { lt: 'row-2' } },
      ],
    });
  });

  it('returns a nextCursor only when an extra row was fetched', () => {
    const rows = [
      { id: 'c', createdAt: new Date('2026-12-10T03:00:00Z') },
      { id: 'b', createdAt: new Date('2026-12-10T02:00:00Z') },
      { id: 'a', createdAt: new Date('2026-12-10T01:00:00Z') },
    ];

    const page = toPage(rows, 2, (row) => row.id);
    expect(page.data).toEqual(['c', 'b']);
    expect(decodeCursor(page.nextCursor!).id).toBe('b');

    const last = toPage(rows.slice(0, 2), 2, (row) => row.id);
    expect(last.nextCursor).toBeNull();
  });

  it('clamps the page size', () => {
    expect(pageSize()).toBe(DEFAULT_PAGE_SIZE);
    expect(pageSize(5)).toBe(5);
    expect(pageSize(10_000)).toBe(MAX_PAGE_SIZE);
    expect(pageSize(0)).toBe(DEFAULT_PAGE_SIZE);
  });
});
