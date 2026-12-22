import { describe, expect, it } from 'vitest';
import { formatCustomerCode, normalizeBusinessPrefix } from './customer-code.js';

describe('customer-code', () => {
  it('formats sequential codes HH-AA001 through HH-AA999 and rolls over to HH-AB001', () => {
    expect(formatCustomerCode('HH', 1)).toBe('HH-AA001');
    expect(formatCustomerCode('HH', 2)).toBe('HH-AA002');
    expect(formatCustomerCode('HH', 3)).toBe('HH-AA003');
    expect(formatCustomerCode('HH', 999)).toBe('HH-AA999');
    expect(formatCustomerCode('HH', 1000)).toBe('HH-AB001');
    expect(formatCustomerCode('HH', 1998)).toBe('HH-AB999');
    expect(formatCustomerCode('HH', 1999)).toBe('HH-AC001');
  });

  it('normalizes explicit prefix or derives from business name', () => {
    expect(normalizeBusinessPrefix('hh', 'Other')).toBe('HH');
    expect(normalizeBusinessPrefix(null, 'History Hotel')).toBe('HH');
    expect(normalizeBusinessPrefix(null, 'Iki Supermarket')).toBe('IS');
    expect(normalizeBusinessPrefix(null, 'Abena')).toBe('AB');
    expect(normalizeBusinessPrefix(null, '')).toBe('CU');
  });
});
