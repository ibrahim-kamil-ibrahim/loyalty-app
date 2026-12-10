import {
  bucketKey,
  buildReportBuckets,
  sumEtb,
  toCsv,
  totalsOf,
  type LedgerRow,
} from './report-utils.js';
import { csvField } from '../common/csv.js';

const row = (
  type: LedgerRow['type'],
  coins: number,
  customerId: string,
  iso: string,
): LedgerRow => ({ type, coins, customerId, createdAt: new Date(iso) });

describe('bucketKey', () => {
  it('uses Addis calendar days, not UTC days', () => {
    expect(bucketKey(new Date('2026-12-10T20:59:00Z'), 'daily')).toBe('2026-12-10');
    expect(bucketKey(new Date('2026-12-10T21:00:00Z'), 'daily')).toBe('2026-12-11');
  });

  it('groups weeks by their Monday', () => {
    // 2026-12-10 is a Thursday; its week starts Monday 2026-12-07.
    expect(bucketKey(new Date('2026-12-10T12:00:00Z'), 'weekly')).toBe('2026-12-07');
    expect(bucketKey(new Date('2026-12-13T12:00:00Z'), 'weekly')).toBe('2026-12-07'); // Sunday
    expect(bucketKey(new Date('2026-12-14T12:00:00Z'), 'weekly')).toBe('2026-12-14'); // Monday
  });

  it('groups months as YYYY-MM', () => {
    expect(bucketKey(new Date('2026-12-10T12:00:00Z'), 'monthly')).toBe('2026-12');
    // 21:00 UTC on the 31st is already the next month in Addis.
    expect(bucketKey(new Date('2026-12-31T21:00:00Z'), 'monthly')).toBe('2027-01');
  });
});

describe('buildReportBuckets', () => {
  const rows = [
    row('EARN', 20, 'c1', '2026-12-01T10:00:00Z'),
    row('EARN', 30, 'c2', '2026-12-01T11:00:00Z'),
    row('REDEEM', -25, 'c1', '2026-12-01T12:00:00Z'),
    row('ADJUST', 5, 'c1', '2026-12-01T13:00:00Z'),
    row('EXPIRE', -5, 'c3', '2026-12-01T14:00:00Z'),
    row('EARN', 10, 'c2', '2026-12-02T09:00:00Z'),
  ];

  it('aggregates issued/redeemed coins and distinct active customers per bucket', () => {
    expect(buildReportBuckets(rows, 'daily')).toEqual([
      { bucket: '2026-12-01', coinsIssued: 50, coinsRedeemed: 25, activeCustomers: 3 },
      { bucket: '2026-12-02', coinsIssued: 10, coinsRedeemed: 0, activeCustomers: 1 },
    ]);
  });

  it('does not double-count a customer active twice in one bucket', () => {
    const [bucket] = buildReportBuckets(
      [row('EARN', 5, 'c1', '2026-12-01T08:00:00Z'), row('EARN', 5, 'c1', '2026-12-01T09:00:00Z')],
      'daily',
    );
    expect(bucket.activeCustomers).toBe(1);
    expect(bucket.coinsIssued).toBe(10);
  });

  it('reports ADJUST and EXPIRE as activity but not as issued/redeemed', () => {
    const [bucket] = buildReportBuckets(
      [row('ADJUST', 7, 'c1', '2026-12-01T08:00:00Z'), row('EXPIRE', -3, 'c2', '2026-12-01T09:00:00Z')],
      'daily',
    );
    expect(bucket).toMatchObject({ coinsIssued: 0, coinsRedeemed: 0, activeCustomers: 2 });
  });

  it('returns an empty report for no rows', () => {
    expect(buildReportBuckets([], 'monthly')).toEqual([]);
  });
});

describe('totals', () => {
  it('sums buckets but takes distinct customers from the raw range', () => {
    const buckets = [
      { bucket: '2026-12-01', coinsIssued: 50, coinsRedeemed: 25, activeCustomers: 3 },
      { bucket: '2026-12-02', coinsIssued: 10, coinsRedeemed: 0, activeCustomers: 1 },
    ];
    expect(totalsOf(buckets, 4, '120.50')).toEqual({
      coinsIssued: 60,
      coinsRedeemed: 25,
      activeCustomers: 4,
      amountEtb: '120.50',
    });
  });
});

describe('sumEtb', () => {
  it('adds EARN amounts exactly, ignoring other types and nulls', () => {
    expect(
      sumEtb([
        { type: 'EARN', amountEtb: '2000.00' },
        { type: 'EARN', amountEtb: '0.10' },
        { type: 'EARN', amountEtb: '0.20' },
        { type: 'REDEEM', amountEtb: null },
        { type: 'ADJUST', amountEtb: '99.99' },
      ]),
    ).toBe('2000.30');
  });

  it('is 0.00 with no earning rows', () => {
    expect(sumEtb([])).toBe('0.00');
  });
});

describe('CSV export', () => {
  it('escapes commas, quotes and newlines', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
  });

  it('writes summary rows then service rows', () => {
    const csv = toCsv(
      [{ bucket: '2026-12-01', coinsIssued: 50, coinsRedeemed: 25, activeCustomers: 3 }],
      [{ name: 'Room, Deluxe', redemptions: 2, coins: 50 }],
    );
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(
      'section,bucket,name,coinsIssued,coinsRedeemed,activeCustomers,redemptions,coins',
    );
    expect(lines[1]).toBe('summary,2026-12-01,,50,25,3,,');
    expect(lines[2]).toBe('service,,"Room, Deluxe",,,,2,50');
  });
});
