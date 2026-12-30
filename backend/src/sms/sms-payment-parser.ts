import { createHash } from 'node:crypto';
import { findPaymentProvider, isTrustedSender } from '../payments/payment-providers.js';
import { parseEbirrSms } from '../payments/ebirr-sms-parser.js';

/**
 * Normalize Ethiopian phone numbers to E.164 format (+2519... or +2517...).
 */
export function normalizeEthPhone(raw?: string): string | undefined {
  if (raw == null || raw.trim() === '') return undefined;

  let digits = raw.trim().replace(/[\s-()]/g, '').replace(/^\+/, '');

  if (digits.startsWith('251')) {
    if (digits.length === 12 && /^251[79]\d{9}$/.test(digits)) {
      return `+${digits}`;
    }
    if (digits.length === 13 && digits.startsWith('2510')) {
      return `+251${digits.slice(4)}`;
    }
    return undefined;
  }

  if (digits.startsWith('0')) {
    if (digits.length === 10 && /^0[79]\d{8}$/.test(digits)) {
      return `+251${digits.slice(1)}`;
    }
    if (digits.length === 9 && /^0[79]\d{7}$/.test(digits)) {
      return `+251${digits.slice(1)}`;
    }
    return undefined;
  }

  if (digits.length === 9 && /[79]\d{8}$/.test(digits)) {
    return `+251${digits}`;
  }

  return undefined;
}

function deterministicHash(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export interface ParsedPaymentSms {
  amount: number;
  txId: string | undefined;
  phone: string | undefined;
  fullName: string | undefined;
  idempotencyKey: string;
}

/**
 * Legacy, conservative SMS parser used only by POST /sms/ingest. The mobile
 * app uses provider-specific parsers; this helper understands only explicit
 * "amount + (tx|ref) + phone" messages and never invents a transaction
 * reference.
 */
export function parsePaymentSms(
  sender: string,
  body: string,
  receivedAt: string,
): ParsedPaymentSms | undefined {
  const text = body.trim();
  if (!text) return undefined;

  const ebirr = findPaymentProvider('ebirr');
  if (ebirr && isTrustedSender(ebirr, sender)) {
    const parsed = parseEbirrSms(sender, body, receivedAt);
    if (parsed.classification !== 'INCOMING_PAYMENT' || !parsed.amountEtb) return undefined;
    const amount = Number.parseFloat(parsed.amountEtb);
    if (!Number.isFinite(amount) || amount <= 0) return undefined;
    return {
      amount,
      txId: parsed.transactionRef ?? undefined,
      phone: parsed.customerPhone ?? undefined,
      fullName: parsed.customerName ?? undefined,
      idempotencyKey: parsed.transactionRef
        ? `sms:${sender}:${parsed.transactionRef}`
        : `sms:${sender}:hash:${deterministicHash(`${body}|${receivedAt}`)}`,
    };
  }

  const amountMatch = text.match(/(?:ETB\s*)?([0-9]{1,3}(?:[.,][0-9]{1,2})?)/i);
  if (!amountMatch) return undefined;

  const amountRaw = amountMatch[1].replace(/,/g, '.');
  const amount = Number.parseFloat(amountRaw);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;

  const txMatch = text.match(/(?:tx|ref|reference)[:\s#]+([A-Za-z0-9_-]{4,40})/i);
  const txId = txMatch ? txMatch[1].toUpperCase() : undefined;

  let phone: string | undefined;
  let fullName: string | undefined;

  const phoneMatch = text.match(/(?:\+?251[79]\d{8}|0[79]\d{8})/);
  if (phoneMatch) {
    phone = normalizeEthPhone(phoneMatch[0]);
    const nameMatch = text.match(/(?:from|by)\s+([A-Za-z][A-Za-z.\s]{2,40}?)(?=\s*(?:[-,.(]|$))/i);
    if (nameMatch) fullName = nameMatch[1].trim();
  }

  const idempotencyKey = txId
    ? `sms:${sender}:${txId}`
    : `sms:${sender}:hash:${deterministicHash(`${body}|${receivedAt}`)}`;

  return { amount, txId, phone, fullName, idempotencyKey };
}
