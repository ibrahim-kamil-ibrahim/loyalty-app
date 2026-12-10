import { ADDIS_OFFSET_MS } from '../coin-engine/addis-time.js';
import { csvField } from '../common/csv.js';

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export type LedgerRow = {
  type: 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';
  coins: number;
  customerId: string;
  createdAt: Date;
};

export type ReportBucket = {
  bucket: string;
  coinsIssued: number;
  coinsRedeemed: number;
  activeCustomers: number;
};

export type ReportTotals = {
  coinsIssued: number;
  coinsRedeemed: number;
  activeCustomers: number;
  /** ETB spent on earning transactions in the range ("revenue influenced"). */
  amountEtb: string;
};

const DAY_MS = 86_400_000;

/**
 * Calendar key of a UTC instant in Africa/Addis_Ababa (UTC+3, no DST):
 * `YYYY-MM-DD` for daily/weekly (weekly = Monday of that week), `YYYY-MM` for monthly.
 */
export function bucketKey(date: Date, period: ReportPeriod): string {
  // Shift into Addis wall-clock so calendar math is plain UTC math.
  const local = new Date(date.getTime() + ADDIS_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const day = local.getUTCDate();
  const pad = (value: number): string => String(value).padStart(2, '0');

  if (period === 'monthly') return `${year}-${pad(month + 1)}`;

  if (period === 'daily') return `${year}-${pad(month + 1)}-${pad(day)}`;

  // Weekly: back up to the Monday of the Addis calendar week.
  const weekday = local.getUTCDay(); // 0 = Sunday
  const daysSinceMonday = (weekday + 6) % 7;
  const monday = new Date(Date.UTC(year, month, day) - daysSinceMonday * DAY_MS);
  return `${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
}

/**
 * Bucket the ledger rows of a period.
 *
 * - coinsIssued: positive coins from EARN.
 * - coinsRedeemed: coins spent by REDEEM (reported as a positive number).
 * - activeCustomers: distinct customers with any ledger activity in the bucket.
 *   ADJUST/EXPIRE move balances but are not counted as issued or redeemed.
 */
export function buildReportBuckets(rows: LedgerRow[], period: ReportPeriod): ReportBucket[] {
  const buckets = new Map<string, { issued: number; redeemed: number; customers: Set<string> }>();

  for (const row of rows) {
    const key = bucketKey(row.createdAt, period);
    const bucket = buckets.get(key) ?? { issued: 0, redeemed: 0, customers: new Set<string>() };

    if (row.type === 'EARN') bucket.issued += row.coins;
    if (row.type === 'REDEEM') bucket.redeemed += -row.coins;
    bucket.customers.add(row.customerId);

    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucket, value]) => ({
      bucket,
      coinsIssued: value.issued,
      coinsRedeemed: value.redeemed,
      activeCustomers: value.customers.size,
    }));
}

export function totalsOf(
  buckets: ReportBucket[],
  distinctCustomers: number,
  amountEtb: string,
): ReportTotals {
  return {
    coinsIssued: buckets.reduce((sum, bucket) => sum + bucket.coinsIssued, 0),
    coinsRedeemed: buckets.reduce((sum, bucket) => sum + bucket.coinsRedeemed, 0),
    // Distinct customers cannot be summed from per-bucket sets.
    activeCustomers: distinctCustomers,
    amountEtb,
  };
}

/**
 * Sum of `amount_etb` over the EARN rows, as an exact decimal string.
 * Uses scaled integer arithmetic (santim) so no float error can creep in.
 */
export function sumEtb(rows: { type: string; amountEtb: string | null }[]): string {
  let santim = 0n;
  for (const row of rows) {
    if (row.type !== 'EARN' || !row.amountEtb) continue;
    const [whole = '0', fraction = ''] = row.amountEtb.split('.');
    santim += BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2) || '0');
  }
  return `${santim / 100n}.${(santim % 100n).toString().padStart(2, '0')}`;
}

export function toCsv(
  buckets: ReportBucket[],
  topServices: { name: string; redemptions: number; coins: number }[],
): string {
  const lines = ['section,bucket,name,coinsIssued,coinsRedeemed,activeCustomers,redemptions,coins'];
  for (const bucket of buckets) {
    lines.push(
      [
        'summary',
        bucket.bucket,
        '',
        bucket.coinsIssued,
        bucket.coinsRedeemed,
        bucket.activeCustomers,
        '',
        '',
      ]
        .map(csvField)
        .join(','),
    );
  }
  for (const service of topServices) {
    lines.push(
      ['service', '', service.name, '', '', '', service.redemptions, service.coins]
        .map(csvField)
        .join(','),
    );
  }
  return lines.join('\r\n');
}
