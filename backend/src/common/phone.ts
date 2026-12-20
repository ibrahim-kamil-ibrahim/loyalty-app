/**
 * Canonicalizes the common Ethiopian mobile formats to E.164:
 *
 *   +251911123456 · 251911123456 · 0911123456 · 911123456  →  +251911123456
 *
 * Used by DTO `@Transform` decorators so every client (web forms, mobile,
 * curl) can send what people actually type. Anything that does not look like
 * an Ethiopian number is returned trimmed, so the DTO's `@Matches` still
 * rejects it with the usual validation error.
 */
export function normalizeEthiopianPhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';

  const original = raw.trim();
  const digits = original.replace(/[^\d+]/g, '').replace(/^\+/, '');

  if (digits.startsWith('251')) {
    // "+251 (0) 911 123 456" keeps the trunk 0 after the country code.
    if (digits.startsWith('2510') && digits.length === 13) {
      return `+251${digits.slice(4)}`;
    }
    return `+${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 10) return `+251${digits.slice(1)}`;
  if (digits.length === 9) return `+251${digits}`;

  return original;
}

/**
 * Masks a phone number for display fallback and audit logs so the full number
 * is not exposed unnecessarily, e.g. `+251911234567` -> `+25191***4567`.
 */
export function maskPhone(raw: string): string {
  const digits = raw.trim();
  if (digits.length <= 6) return '***';
  const head = digits.slice(0, Math.min(6, digits.length - 4));
  const tail = digits.slice(-4);
  return `${head}***${tail}`;
}
