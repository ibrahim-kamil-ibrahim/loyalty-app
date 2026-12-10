import { randomInt } from 'node:crypto';

/**
 * Redemption codes are shown to a human and typed/scanned by staff, so use an
 * unambiguous alphabet (no 0/O, 1/I/L) and cryptographically random picks.
 *
 * 10 characters over 31 symbols ≈ 49 bits of entropy; combined with a 5-minute
 * TTL and staff-side rate limiting that is not brute-forceable.
 */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const REDEMPTION_CODE_LENGTH = 10;

export function generateRedemptionCode(): string {
  let code = '';
  for (let index = 0; index < REDEMPTION_CODE_LENGTH; index++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}
