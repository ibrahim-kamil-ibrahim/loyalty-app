/** Pure FIFO replay of a wallet's ledger, used by the expiry job. */

export type LedgerEntry = { coins: number; createdAt: Date };
export type CoinLot = { remaining: number; at: Date };

const DAY_MS = 86_400_000;

/**
 * Replay entries oldest-first as coin lots: positive entries open a lot at
 * their timestamp, negative entries (REDEEM, EXPIRE, negative ADJUST) consume
 * the oldest lots first. Returns the still-unspent lots.
 *
 * Replay is what makes the job idempotent: after it writes an EXPIRE row, that
 * negative entry consumes the expired lots, so a second run computes 0.
 */
export function replayLots(entries: LedgerEntry[]): CoinLot[] {
  const lots: CoinLot[] = [];

  for (const entry of entries) {
    if (entry.coins > 0) {
      lots.push({ remaining: entry.coins, at: entry.createdAt });
      continue;
    }

    let toConsume = -entry.coins;
    while (toConsume > 0 && lots.length > 0) {
      const lot = lots[0];
      const take = Math.min(lot.remaining, toConsume);
      lot.remaining -= take;
      toConsume -= take;
      if (lot.remaining === 0) lots.shift();
    }
  }

  return lots;
}

/** Coins sitting in lots opened before `cutoff` (i.e. that should expire now). */
export function expiredRemaining(entries: LedgerEntry[], cutoff: Date): number {
  return replayLots(entries)
    .filter((lot) => lot.at.getTime() < cutoff.getTime())
    .reduce((sum, lot) => sum + lot.remaining, 0);
}

/**
 * Unspent lots that are not expired yet but will expire within `warnDays`.
 * A lot expires at `lot.at + expiryDays`.
 */
export function expiringLotsWithin(
  entries: LedgerEntry[],
  now: Date,
  expiryDays: number,
  warnDays: number,
): CoinLot[] {
  const cutoff = new Date(now.getTime() - expiryDays * DAY_MS);
  const soon = new Date(cutoff.getTime() + warnDays * DAY_MS);

  return replayLots(entries).filter(
    (lot) => lot.at.getTime() >= cutoff.getTime() && lot.at.getTime() < soon.getTime(),
  );
}

/**
 * Coins in lots that are not expired yet but will expire within `warnDays`
 * (used for the "your coins expire soon" notification).
 */
export function expiringWithin(
  entries: LedgerEntry[],
  now: Date,
  expiryDays: number,
  warnDays: number,
): number {
  return expiringLotsWithin(entries, now, expiryDays, warnDays).reduce(
    (sum, lot) => sum + lot.remaining,
    0,
  );
}

/** Earliest expiry instant among the lots expiring within `warnDays`. */
export function nextExpiryDate(
  entries: LedgerEntry[],
  now: Date,
  expiryDays: number,
  warnDays: number,
): Date | null {
  const lots = expiringLotsWithin(entries, now, expiryDays, warnDays);
  if (lots.length === 0) return null;
  let earliest = Infinity;
  for (const lot of lots) {
    const expiresAt = lot.at.getTime() + expiryDays * DAY_MS;
    if (expiresAt < earliest) earliest = expiresAt;
  }
  return new Date(earliest);
}
