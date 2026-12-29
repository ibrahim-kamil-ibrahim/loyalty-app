import {
  expiredRemaining,
  expiringWithin,
  nextExpiryDate,
  type LedgerEntry,
} from './coin-lots.js';

const at = (iso: string): Date => new Date(iso);
const cutoff = at('2026-12-01T00:00:00.000Z');

function entry(coins: number, iso: string): LedgerEntry {
  return { coins, createdAt: at(iso) };
}

describe('expiredRemaining (FIFO lot replay)', () => {
  it('returns 0 for an empty ledger', () => {
    expect(expiredRemaining([], cutoff)).toBe(0);
  });

  it('expires unspent coins older than the cutoff', () => {
    expect(expiredRemaining([entry(100, '2026-11-01T00:00:00.000Z')], cutoff)).toBe(100);
  });

  it('leaves fresh coins alone', () => {
    expect(expiredRemaining([entry(100, '2026-12-05T00:00:00.000Z')], cutoff)).toBe(0);
  });

  it('spends the oldest lot first', () => {
    const entries = [
      entry(50, '2026-11-01T00:00:00.000Z'), // old
      entry(50, '2026-12-05T00:00:00.000Z'), // fresh
      entry(-50, '2026-12-06T00:00:00.000Z'), // redeem
    ];
    // The redeem consumed the old lot, so nothing old is left.
    expect(expiredRemaining(entries, cutoff)).toBe(0);
  });

  it('expires only what is left of the old lot after a partial spend', () => {
    const entries = [
      entry(50, '2026-11-01T00:00:00.000Z'),
      entry(-20, '2026-11-02T00:00:00.000Z'),
    ];
    expect(expiredRemaining(entries, cutoff)).toBe(30);
  });

  it('is idempotent once the EXPIRE row is in the ledger', () => {
    const entries = [
      entry(50, '2026-11-01T00:00:00.000Z'),
      entry(-50, '2026-12-02T00:00:00.000Z'), // the EXPIRE row a previous run wrote
    ];
    expect(expiredRemaining(entries, cutoff)).toBe(0);
  });

  it('treats positive ADJUST as a lot and negative ADJUST as a spend', () => {
    const entries = [
      entry(10, '2026-11-01T00:00:00.000Z'),
      entry(5, '2026-11-05T00:00:00.000Z'), // positive adjust = new lot
      entry(-12, '2026-11-06T00:00:00.000Z'), // negative adjust consumes FIFO
    ];
    expect(expiredRemaining(entries, cutoff)).toBe(3);
  });

  it('ignores a redeem that exceeds the recorded lots (defensive)', () => {
    const entries = [
      entry(10, '2026-11-01T00:00:00.000Z'),
      entry(-30, '2026-11-02T00:00:00.000Z'),
    ];
    expect(expiredRemaining(entries, cutoff)).toBe(0);
  });
});

describe('expiringWithin (warning window)', () => {
  // 30-day expiry, warn 7 days before: a lot is "soon" between 23 and 30 days old.
  const now = at('2026-12-08T00:00:00.000Z');

  it('counts lots inside the warning window', () => {
    const entries = [entry(40, '2026-11-10T00:00:00.000Z')]; // 28 days old
    expect(expiringWithin(entries, now, 30, 7)).toBe(40);
  });

  it('ignores fresh lots and already-expired lots', () => {
    expect(expiringWithin([entry(10, '2026-12-01T00:00:00.000Z')], now, 30, 7)).toBe(0); // 7 days old
    expect(expiringWithin([entry(10, '2026-10-01T00:00:00.000Z')], now, 30, 7)).toBe(0); // 68 days old
  });

  it('respects FIFO spending before warning', () => {
    const entries = [
      entry(40, '2026-11-10T00:00:00.000Z'), // in the window
      entry(-40, '2026-11-20T00:00:00.000Z'), // spent
    ];
    expect(expiringWithin(entries, now, 30, 7)).toBe(0);
  });

  it('returns the earliest expiry date among expiring lots', () => {
    const entries = [
      entry(40, '2026-11-10T00:00:00.000Z'), // expires 2026-12-10
      entry(20, '2026-11-12T00:00:00.000Z'), // expires 2026-12-12
    ];
    expect(nextExpiryDate(entries, now, 30, 7)?.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(nextExpiryDate([entry(10, '2026-12-01T00:00:00.000Z')], now, 30, 7)).toBeNull();
  });
});
