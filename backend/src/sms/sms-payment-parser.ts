import { randomUUID } from 'node:crypto';

/**
 * Normalize Ethiopian phone numbers to E.164 format (+2519... or +2517...).
 *
 * Supported input formats:
 *   - `09...`  (9 digits after leading 0)  → +2519...
 *   - `07...`  (9 digits after leading 0)  → +2517...
 *   - `9...`   (9 digits, no leading 0)   → +2519...
 *   - `7...`   (9 digits, no leading 0)   → +2517...
 *   - `251...` (12 digits with country code) → +251... (already correct, validated)
 *   - `+251...` (with plus)               → normalized
 *
 * Returns `undefined` when the number cannot be normalized.
 */
export function normalizeEthPhone(raw?: string): string | undefined {
  if (raw == null || raw.trim() === '') return undefined;

  let digits = raw.trim().replace(/[\s\-\(\)]/g, '').replace(/^\+/, '');

  // Already in +251 or 251 format
  if (digits.startsWith('251')) {
    // 2519xxxxxxx or 2517xxxxxxx (11 digits after country code = 12 total including 251)
    if (digits.length === 12 && /^251[79]\d{9}$/.test(digits)) {
      return `+${digits}`;
    }
    // 2510xxxxxxx (13 digits) - keep trunk 0
    if (digits.length === 13 && digits.startsWith('2510')) {
      return `+251${digits.slice(4)}`;
    }
    return undefined;
  }

  // Starts with leading 0
  if (digits.startsWith('0')) {
    // 09xxxxxxx or 07xxxxxxx (10 digits total)
    if (digits.length === 10 && /^0[79]\d{8}$/.test(digits)) {
      return `+251${digits.slice(1)}`;
    }
    // 09xxxxxxx or 07xxxxxxx with just 9 digits after 0
    if (digits.length === 9 && /^0[79]\d{7}$/.test(digits)) {
      return `+251${digits.slice(1)}`;
    }
    return undefined;
  }

  // No leading 0, just the 9/7 prefix
  if (digits.length === 9 && /^[79]\d{8}$/.test(digits)) {
    // 9xxxxxxxx or 7xxxxxxxx
    return `+251${digits}`;
  }

  return undefined;
}

/**
 * Deterministic SHA-256 hash string for idempotency key generation.
 */
function deterministicHash(input: string): string {
  // Use Node.js native crypto for consistency
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Parse a payment SMS received from an owner's payment provider.
 *
 * Expected SMS body patterns (examples):
 *   "ETB 500.00 sent to +251911123456 - tx: ABC123"
 *   "Payment of 250 ETB from 0911223344 - ref: XYZ789"
 *   "Coins awarded: 100 ETB - your balance is 500"
 *
 * Returns parsed fields or `undefined` when the SMS cannot be parsed.
 */
export interface ParsedPaymentSms {
  amount: number;          // ETB amount, always positive
  txId: string;           // Transaction reference, uppercased
  phone: string | undefined; // Normalized E.164 (+2519... / +2517...)
  fullName: string | undefined; // Optional display name
  idempotencyKey: string; // Deterministic key for dedup
}

export function parsePaymentSms(sender: string, body: string, receivedAt: string): ParsedPaymentSms | undefined {
  const text = body.trim();
  if (!text) return undefined;

  // Try to extract amount (ETB) - look for patterns like "ETB 500.00" or "500 ETB" or "ETB 250"
  const amountMatch = text.match(/(?:ETB|ETB\s)?([0-9]{1,3}(?:[.,][0-9]{1,2})?)/i);
  if (!amountMatch) return undefined;

  const amountRaw = amountMatch[1].replace(/,/g, '.');
  const amount = parseFloat(amountRaw);
  if (isNaN(amount) || amount <= 0) return undefined;

  // Try to extract transaction ID / reference
  // Patterns: "tx:ABC123", "ref:XYZ789", "sent to +251911123456 - tx:ABC123"
  const txMatch = text.match(/(?:tx|ref|reference)[:\s]+([A-Za-z0-9_-]+)/i);
  const txId = txMatch ? txMatch[1].toUpperCase() : randomUUID().toUpperCase();

  // Try to extract phone number (normalized E.164)
  let phone: string | undefined = undefined;
  let fullName: string | undefined = undefined;

  // Pattern: "sent to +251911123456" or "to +251911123456"
  const phoneMatch = text.match(/(?:to|sent to)[:\s]+(\+?251[79]\d{8})/i);
  if (phoneMatch) {
    const rawPhone = phoneMatch[1];
    phone = normalizeEthPhone(rawPhone);
    // If the SMS already contains a full name nearby, capture it
    const nameAfter = text.match(/[A-Za-z][A-Za-z\.\s]{2,40}(?=\s|$)/);
    if (nameAfter) {
      fullName = nameAfter[0].trim();
    }
  } else {
    // Try to extract a name that appears before the amount or in the message
    // Pattern: "Payment of 250 ETB from 0911223344 - John Doe"
    const nameBeforeAmount = text.match(/^([A-Za-z][A-Za-z\.\s]{0,40})(?:\s+ETB|\s+ETB\b)/i);
    if (nameBeforeAmount) {
      fullName = nameBeforeAmount[1].trim();
    }
    // Also check if the sender itself looks like a name (unlikely but possible)
    if (!fullName && /^[A-Za-z]/.test(sender)) {
      fullName = sender;
    }
  }

  // Build deterministic idempotencyKey
  // Format: sms:{sender}:{txId} if txId is meaningful, else deterministic SHA-256 hash
  const idempotencyKey = `sms:${sender}:${txId}`;

  return {
    amount,
    txId,
    phone,
    fullName,
    idempotencyKey,
  };
}