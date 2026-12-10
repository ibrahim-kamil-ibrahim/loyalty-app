import { startOfDayAddis } from './addis-time.js';

describe('startOfDayAddis', () => {
  it('is midnight in Addis (UTC+3), not UTC', () => {
    // 01:00 UTC on Dec 10 = 04:00 in Addis, same calendar day.
    expect(startOfDayAddis(new Date('2026-12-10T01:00:00.000Z')).toISOString()).toBe(
      '2026-12-09T21:00:00.000Z',
    );
  });

  it('keeps the same day until 21:00 UTC', () => {
    // 20:59:59 UTC on Dec 10 = 23:59:59 in Addis.
    expect(startOfDayAddis(new Date('2026-12-10T20:59:59.000Z')).toISOString()).toBe(
      '2026-12-09T21:00:00.000Z',
    );
  });

  it('rolls over at 21:00 UTC (midnight Addis)', () => {
    expect(startOfDayAddis(new Date('2026-12-10T21:00:00.000Z')).toISOString()).toBe(
      '2026-12-10T21:00:00.000Z',
    );
  });
});
