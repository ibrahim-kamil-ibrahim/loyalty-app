import { normalizeEthiopianPhone } from './phone.js';

describe('normalizeEthiopianPhone', () => {
  it.each([
    ['+251911123456', '+251911123456'],
    ['251911123456', '+251911123456'],
    ['0911123456', '+251911123456'],
    ['911123456', '+251911123456'],
    ['+251 (0) 911 123 456', '+251911123456'],
    ['  +251 711 123 456 ', '+251711123456'],
    ['0711123456', '+251711123456'],
    ['0987354419', '+251987354419'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeEthiopianPhone(input)).toBe(expected);
  });

  it.each(['', '12345', 'not a phone', undefined, null, 42])(
    'leaves %j unusable so validation rejects it',
    (input) => {
      expect(normalizeEthiopianPhone(input)).not.toMatch(/^\+251[1-9]\d{8}$/);
    },
  );
});
