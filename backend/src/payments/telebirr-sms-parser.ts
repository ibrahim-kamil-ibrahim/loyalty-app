import { createHash } from 'node:crypto';
import { findPaymentProvider, isTrustedSender } from './payment-providers.js';
import { normalizeEthPhone } from '../sms/sms-payment-parser.js';

/**
 * Dedicated Telebirr SMS parser.
 *
 * The mobile app detects and parses Telebirr SMS independently from EBirr.
 * The backend re-parses untrusted fields for legacy ingestion, review-queue
 * diagnostics and optional screenshot evidence only; it never treats an SMS
 * sender alias or OCR text as cryptographic proof of payment.
 */
export const TELEBIRR_PARSER_VERSION = 'telebirr-2';

export const TELEBIRR_TEMPLATE_IDS = [
  'telebirr-merchant-received-v1',
  'telebirr-received-from-v1',
  'telebirr-generic-incoming-v1',
  'telebirr-outgoing-transfer-v1',
  'telebirr-payment-reversal-v1',
  'telebirr-payment-failed-v1',
  'telebirr-otp-only-v1',
  'telebirr-unknown-v1',
] as const;

export type TelebirrTemplateId = (typeof TELEBIRR_TEMPLATE_IDS)[number];
export type TelebirrSmsClassification =
  | 'INCOMING_PAYMENT'
  | 'OUTGOING_PAYMENT'
  | 'PAYMENT_REVERSAL'
  | 'PAYMENT_FAILED'
  | 'OTP_ONLY'
  | 'UNKNOWN';

export type TelebirrParsedSms = {
  providerId: 'telebirr';
  providerName: 'Telebirr';
  originalSms: string;
  parserVersion: string;
  senderTrusted: boolean;
  classification: TelebirrSmsClassification;
  transactionRef: string | null;
  amountEtb: string | null;
  currency: string | null;
  customerName: string | null;
  customerPhone: string | null;
  payerAccountMasked: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
  receiptUrl: string | null;
  parserTemplate: TelebirrTemplateId;
  parserConfidence: number;
  reason: string | null;
  rawSmsHash: string;
};

const TELEBIRR_SENDER_ALIASES = ['telebirr', '127'];

export function isTrustedTelebirrSender(sender: string): boolean {
  const lower = sender.trim().toLowerCase();
  if (!lower) return false;
  return TELEBIRR_SENDER_ALIASES.some((alias) => lower.includes(alias));
}

function normalizeText(raw: string): string {
  return raw
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

const OTP_PATTERN = /\b(?:otp|one[\s-]?time|verification\s*code|verify\s*code|password|passcode|pin)\b/i;
const OTP_DISCLAIMER_PATTERN =
  /(?:do\s+not|don'?t|never)\s+share.{0,40}\b(?:otp|pin|password|passcode)\b/i;
const FAILURE_PATTERNS = [
  /\b(?:payment|transaction|transfer|purchase)\s+(?:has\s+)?(?:failed|been\s+declined|been\s+rejected|was\s+unsuccessful)\b/i,
  /\b(?:failed|unsuccessful|declined|rejected|cancell?ed|incomplete)\b/i,
  /\bnot\s+(?:successful|completed|processed)\b/i,
  /\binsufficient\s+(?:balance|funds?)\b/i,
];
const REVERSAL_PATTERNS = [
  /\brevers(?:al|ed)\b/i,
  /\bhas\s+been\s+refunded\b/i,
  /\brefund(?:ed)?\b/i,
  /\bchargeback\b/i,
  /\btransaction\s+(?:has\s+been\s+)?returned\b/i,
];
const OUTGOING_PATTERNS = [
  /\byou\s+have\s+(?:successfully\s+)?(?:sent|paid|transferred|withdrawn)\b/i,
  /\b(?:sent|transferred|paid)\s+(?:etb|birr)?\s*[0-9][0-9,.]*\s*(?:etb|birr)?\s+to\b/i,
  /\b(?:etb|birr)\s*[0-9][0-9,.]*\s+(?:has\s+been\s+)?(?:debited|withdrawn|sent|transferred|paid)\b/i,
  /\bdebited\s+(?:from|with|your)\b/i,
  /\bwithdrawal\b/i,
  /\bairtime\b/i,
  /\bbill\s+payment\b/i,
];
const INCOMING_PATTERNS = [
  /\breceived\s+from\b/i,
  /\byou\s+have\s+received\b/i,
  /\b(?:etb|birr)\s*[0-9][0-9,.]*\s*(?:has\s+been\s+)?(?:received|credited|deposited)\b/i,
  /\breceived\s+(?:etb|birr)\b/i,
  /\b(?:credited|deposited)\s+(?:to|into|with)\b/i,
  /\bpayment\s+(?:of\s+.+?\s+)?received\b/i,
  /\bhas\s+been\s+credited\b/i,
  /\btransferred\s+to\s+you\b/i,
];

const NAME_STOP_WORDS = new Set([
  'account',
  'accounts',
  'bank',
  'beneficiary',
  'birr',
  'business',
  'client',
  'customer',
  'etb',
  'merchant',
  'mobile',
  'number',
  'payment',
  'phone',
  'receiver',
  'recipient',
  'sender',
  'telebirr',
  'transfer',
  'unknown',
  'wallet',
]);
const INVALID_REFERENCE_WORDS = new Set([
  'SUCCESS',
  'SUCCESSFUL',
  'FAILED',
  'COMPLETED',
  'PAYMENT',
  'RECEIVED',
  'CONFIRMED',
]);
const LETTER = 'A-Za-z\\u00C0-\\u024F\\u1E00-\\u1EFF\\u1200-\\u137F';
const NAME_TOKEN = `[${LETTER}][${LETTER}.'\\u2019-]*`;
const NAME_SEQUENCE = `${NAME_TOKEN}(?:\\s+${NAME_TOKEN}){0,5}`;

function normalizeAmount(raw: string): string | null {
  let value = raw.trim();
  if (value.includes(',') && value.includes('.')) {
    value = value.replaceAll(',', '');
  } else if (value.includes(',')) {
    const parts = value.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      value = `${parts[0]}.${parts[1]}`;
    } else {
      value = parts.join('');
    }
  }
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  if (Number.parseFloat(value) <= 0) return null;
  return value;
}

function stripNonTransactionAmounts(text: string): string {
  return text
    .replace(
      /\b(?:your\s+)?(?:current\s+)?balance(?:\s+is)?\s*[:=]?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*/gi,
      ' ',
    )
    .replace(
      /\b(?:service\s+charge|charge|fee|vat|tax|commission|discount|tip)(?:\s*\([^)]*\))?\s*(?:of|=|:)?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*/gi,
      ' ',
    );
}

export function extractTelebirrAmount(body: string): { amountEtb: string; currency: string } | null {
  const text = normalizeText(body);
  if (!/(?:ETB|Birr|\u1265\u122D)/i.test(text)) return null;
  const working = stripNonTransactionAmounts(text);
  const number = '(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const patterns = [
    new RegExp(`\\b(?:ETB|Birr|\\u1265\\u122D)\\s*[:#-]?\\s*(${number})`, 'i'),
    new RegExp(`(${number})\\s*(?:ETB|Birr|\\u1265\\u122D)\\b`, 'i'),
    new RegExp(
      `\\b(?:received|credited|deposited|transferred|sent|paid|amount)\\s*[:=-]?\\s*(?:ETB|Birr)?\\s*(${number})`,
      'i',
    ),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(working);
    if (!match) continue;
    const amountEtb = normalizeAmount(match[1]);
    if (amountEtb) return { amountEtb, currency: 'ETB' };
  }
  return null;
}

export function extractTelebirrReference(body: string): string | null {
  const text = normalizeText(body);
  const patterns = [
    /\btransaction\s*\.?\s*(?:id|no\.?|number|ref(?:erence)?|code|rrn)\s*(?:no\.?|number|id)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:txn|trx|trans|transfer)\s*\.?\s*(?:id|no\.?|number|ref(?:erence)?|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:ref(?:erence)?|rrn)\b\s*\.?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\breceipt\s*(?:no\.?|number|id|#)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const ref = match[1].toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{3,39}$/.test(ref)) continue;
    if (!/\d/.test(ref)) continue;
    if (INVALID_REFERENCE_WORDS.has(ref)) continue;
    return ref;
  }
  return null;
}

function extractPhoneToken(text: string): string | null {
  const pattern = /(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])/g;
  for (const match of text.matchAll(pattern)) {
    const normalized = normalizeEthPhone(match[0]);
    if (normalized) return normalized;
  }
  return null;
}

function cleanName(raw: string): string | null {
  let value = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(new RegExp(`[^${LETTER}.'\\u2019\\- ]+`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.'\u2019\- ]+|[.'\u2019\- ]+$/g, '');
  if (value.length < 2 || value.length > 80) return null;
  const tokens = value.split(' ').filter(Boolean);
  if (tokens.length === 0) return null;
  const generic = tokens.every((token) =>
    NAME_STOP_WORDS.has(token.toLowerCase().replace(/[.'\u2019-]/g, '')),
  );
  if (generic) return null;
  if (!new RegExp(`[${LETTER}]`).test(value)) return null;
  return value;
}

function normalizeAccountToken(raw: string): string | null {
  const value = raw
    .trim()
    .replace(/[\s-]/g, '')
    .replace(/[xX]/g, '*');
  if (!/^[0-9*]{4,64}$/.test(value)) return null;
  const digits = value.replace(/\*/g, '');
  if (digits.length < 4) return null;
  return value;
}

function extractSenderParty(text: string): {
  name: string | null;
  phone: string | null;
  payerAccountMasked: string | null;
} {
  const startPattern = /\b(?:received\s+from|credited\s+from|paid\s+by|payment\s+from|from)\s+/gi;
  for (const start of text.matchAll(startPattern)) {
    const begin = (start.index ?? 0) + start[0].length;
    const tail = text.slice(begin, begin + 200);
    const stop = /[.;\n]|,\s*(?:date|ref(?:erence)?|transaction|txn|trx|reason|phone|mobile)\b|\s+(?:mobile\s+number|phone\s+number|on\s+\d|at\s+\d|date\b|ref(?:erence)?\b|transaction\b|txn\b|trx\b|via\b|reason\b|your\s+(?:current\s+)?balance\b)/i.exec(tail);
    let segment = (stop ? tail.slice(0, stop.index) : tail).trim();
    segment = segment.replace(/[,\s]+$/, '');
    if (!segment) continue;

    const phone = extractPhoneToken(segment);
    const parens = [...segment.matchAll(/\(([^)]+)\)/g)].map((match) => match[1].trim());
    let parenName: string | null = null;
    for (const value of parens) {
      if (extractPhoneToken(value) == null && new RegExp(`[${LETTER}]`).test(value)) {
        parenName = cleanName(value);
        if (parenName) break;
      }
    }

    let payerAccountMasked: string | null = null;
    const maskedMatch = /(?:^|\s)((?:251|0)?[79][0-9*]{8,14}|[0-9][0-9*Xx]{3,31})(?:\s|$)/.exec(segment);
    if (maskedMatch && maskedMatch[1].includes('*')) {
      payerAccountMasked = normalizeAccountToken(maskedMatch[1]);
    } else if (/account\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,31})/i.test(segment)) {
      const accountMatch = /account\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,31})/i.exec(segment);
      if (accountMatch) payerAccountMasked = normalizeAccountToken(accountMatch[1]);
    }

    const withoutPhones = segment
      .replace(/\([^)]*\)/g, ' ')
      .replace(/(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])/g, ' ')
      .replace(/\b(?:phone|mobile|number|account|wallet|telebirr|etb|birr)\b/gi, ' ')
      .replace(/(?:^|\s)(?:251|0)?[79][0-9*]{8,14}(?:\s|$)/g, ' ')
      .replace(/[0-9*Xx]{4,}/g, ' ');
    const outsideName = cleanName(withoutPhones);
    const name = outsideName ?? parenName;
    if (name == null && phone == null && payerAccountMasked == null) continue;
    return { name, phone, payerAccountMasked };
  }
  return { name: null, phone: null, payerAccountMasked: null };
}

function trimReceiverText(raw: string): string {
  const sentence = /\.\s/.exec(raw);
  return sentence ? raw.slice(0, sentence.index) : raw;
}

function extractReceiver(text: string): { name: string | null; account: string | null } {
  const labelled = /\b(?:receiver(?:\s+name)?|beneficiary|merchant(?:\s+name)?|payee)\s*[:\-]\s*([^\n,;.]{2,80})/i.exec(text);
  if (labelled) {
    const name = cleanName(trimReceiverText(labelled[1]));
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      const accountMatch = /\breceiver\s+account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})/i.exec(text);
      return { name, account: accountMatch ? normalizeAccountToken(accountMatch[1]) : null };
    }
  }

  const receiverAccountMatch = /\b(?:receiver|recipient|merchant)\s+account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})/i.exec(text);
  const receiverAccount = receiverAccountMatch
    ? normalizeAccountToken(receiverAccountMatch[1])
    : null;

  const toAccount = /\b(?:credited\s+to|deposited\s+(?:to|into)|to|into)\s+(?:your\s+|the\s+)?(?:telebirr\s+)?(?:wallet\s+)?account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})/i.exec(text);
  if (toAccount) {
    return { name: null, account: normalizeAccountToken(toAccount[1]) };
  }

  const namedAccount = new RegExp(
    `\\b(?:credited\\s+to|deposited\\s+(?:to|into)|to|into)\\s+(${NAME_SEQUENCE})\\s+(?:'s\\s+)?(?:telebirr\\s+)?(?:wallet\\s+)?account\\s*(?:no\\.?|number|#)?\\s*[:#-]?\\s*([0-9*Xx][0-9*Xx-]{3,63})`,
    'i',
  ).exec(text);
  if (namedAccount) {
    const name = cleanName(trimReceiverText(namedAccount[1]));
    const account = normalizeAccountToken(namedAccount[2]);
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      return { name, account };
    }
    return { name: null, account };
  }

  const creditedTo = new RegExp(
    `\\b(?:credited\\s+to|deposited\\s+(?:to|into))\\s+(${NAME_SEQUENCE})`,
    'i',
  ).exec(text);
  if (creditedTo) {
    const name = cleanName(trimReceiverText(creditedTo[1]));
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      return { name, account: receiverAccount };
    }
  }

  const dear = new RegExp(`\\bDear\\s+(${NAME_SEQUENCE})`, 'i').exec(text);
  if (dear) {
    let candidate = dear[1];
    const stop = /\s+(?:you\s+(?:have|received|got|sent|transferred)|has\s+been|have\s+been|from\b|to\b|for\b|on\b|at\b|with\b|via\b|account\b|wallet\b|amount\b|transaction\b|ref(?:erence)?\b).*/i.exec(candidate);
    if (stop) candidate = candidate.slice(0, stop.index);
    const name = cleanName(candidate);
    if (name) return { name, account: receiverAccount };
  }
  return { name: null, account: receiverAccount };
}

function normalizeYear(raw: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return 0;
  if (raw.length <= 2) return value >= 70 ? 1900 + value : 2000 + value;
  return value;
}

function formatDateOnly(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}

function addisToInstant(
  year: number,
  month: number,
  day: number,
  hourRaw: string | null,
  minuteRaw: string | null,
  secondRaw: string | null,
  ampm: string | null,
): Date | null {
  const dateOnly = formatDateOnly(year, month, day);
  if (!dateOnly || hourRaw == null || minuteRaw == null) return null;
  let hour = Number.parseInt(hourRaw, 10);
  const minute = Number.parseInt(minuteRaw, 10);
  const second = secondRaw ? Number.parseInt(secondRaw, 10) : 0;
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) {
    return null;
  }
  if (ampm) {
    const marker = ampm.toUpperCase();
    if (marker === 'PM' && hour < 12) hour += 12;
    if (marker === 'AM' && hour === 12) hour = 0;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null;
  }
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - 3 * 60 * 60 * 1000);
}

function monthNumber(name: string): number {
  const months: Record<string, number> = {
    JAN: 1,
    FEB: 2,
    MAR: 3,
    APR: 4,
    MAY: 5,
    JUN: 6,
    JUL: 7,
    AUG: 8,
    SEP: 9,
    OCT: 10,
    NOV: 11,
    DEC: 12,
  };
  return months[name.toUpperCase()] ?? 0;
}

export type TelebirrDateInfo = {
  instant: Date | null;
  dateOnly: string | null;
  invalid: boolean;
};

export function extractTelebirrDateInfo(body: string): TelebirrDateInfo {
  const text = normalizeText(body);
  const iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b/i.exec(text);
  if (iso) {
    const year = Number.parseInt(iso[1], 10);
    const month = Number.parseInt(iso[2], 10);
    const day = Number.parseInt(iso[3], 10);
    const dateOnly = formatDateOnly(year, month, day);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (iso[4] == null) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, iso[4], iso[5], iso[6], iso[7]);
    return instant
      ? { instant, dateOnly: null, invalid: false }
      : { instant: null, dateOnly: null, invalid: true };
  }

  const numeric = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b/i.exec(text);
  if (numeric) {
    const day = Number.parseInt(numeric[1], 10);
    const month = Number.parseInt(numeric[2], 10);
    const year = normalizeYear(numeric[3]);
    const dateOnly = formatDateOnly(year, month, day);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (numeric[4] == null) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, numeric[4], numeric[5], numeric[6], numeric[7]);
    return instant
      ? { instant, dateOnly: null, invalid: false }
      : { instant: null, dateOnly: null, invalid: true };
  }

  const months = 'JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC';
  const mdy = new RegExp(
    `\\b(${months})[A-Za-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{2,4})(?:[,\\s]+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(AM|PM))?)?\\b`,
    'i',
  ).exec(text);
  if (mdy) {
    const month = monthNumber(mdy[1]);
    const day = Number.parseInt(mdy[2], 10);
    const year = normalizeYear(mdy[3]);
    const dateOnly = formatDateOnly(year, month, day);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (mdy[4] == null) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, mdy[4], mdy[5], mdy[6], mdy[7]);
    return instant
      ? { instant, dateOnly: null, invalid: false }
      : { instant: null, dateOnly: null, invalid: true };
  }

  const dmy = new RegExp(
    `\\b(\\d{1,2})\\s+(${months})[A-Za-z]*\\s+(\\d{2,4})(?:[,\\s]+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(AM|PM))?)?\\b`,
    'i',
  ).exec(text);
  if (dmy) {
    const day = Number.parseInt(dmy[1], 10);
    const month = monthNumber(dmy[2]);
    const year = normalizeYear(dmy[3]);
    const dateOnly = formatDateOnly(year, month, day);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (dmy[4] == null) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, dmy[4], dmy[5], dmy[6], dmy[7]);
    return instant
      ? { instant, dateOnly: null, invalid: false }
      : { instant: null, dateOnly: null, invalid: true };
  }
  return { instant: null, dateOnly: null, invalid: false };
}

function extractReceiptUrl(text: string): string | null {
  const pattern = /https:\/\/[^\s<>"')}\]]+/gi;
  for (const match of text.matchAll(pattern)) {
    const value = match[0].replace(/[.,;:!?]+$/, '');
    if (value.length <= 2048) return value;
  }
  return null;
}

function extractOtpOnly(text: string, amountInfo: { amountEtb: string } | null): boolean {
  if (!OTP_PATTERN.test(text)) return false;
  const hasCreditCue = INCOMING_PATTERNS.some((pattern) => pattern.test(text));
  const disclaimer = OTP_DISCLAIMER_PATTERN.test(text);
  return !(disclaimer && hasCreditCue && amountInfo != null);
}

export function classifyTelebirrSms(body: string): TelebirrSmsClassification {
  const text = normalizeText(body);
  if (!text) return 'UNKNOWN';
  const amountInfo = extractTelebirrAmount(text);
  if (extractOtpOnly(text, amountInfo)) return 'OTP_ONLY';
  if (FAILURE_PATTERNS.some((pattern) => pattern.test(text))) return 'PAYMENT_FAILED';
  if (REVERSAL_PATTERNS.some((pattern) => pattern.test(text))) return 'PAYMENT_REVERSAL';
  const outgoing = OUTGOING_PATTERNS.some((pattern) => pattern.test(text));
  const incoming = INCOMING_PATTERNS.some((pattern) => pattern.test(text));
  if (outgoing && incoming) return 'UNKNOWN';
  if (outgoing) return 'OUTGOING_PAYMENT';
  if (incoming) return 'INCOMING_PAYMENT';
  return 'UNKNOWN';
}

function chooseTemplate(
  classification: TelebirrSmsClassification,
  context: { text: string; hasAmount: boolean },
): { id: TelebirrTemplateId; baseConfidence: number } {
  if (classification === 'OUTGOING_PAYMENT') {
    return { id: 'telebirr-outgoing-transfer-v1', baseConfidence: 0.5 };
  }
  if (classification === 'PAYMENT_REVERSAL') {
    return { id: 'telebirr-payment-reversal-v1', baseConfidence: 0.55 };
  }
  if (classification === 'PAYMENT_FAILED') {
    return { id: 'telebirr-payment-failed-v1', baseConfidence: 0.55 };
  }
  if (classification === 'OTP_ONLY') {
    return { id: 'telebirr-otp-only-v1', baseConfidence: 0 };
  }
  if (classification === 'UNKNOWN') {
    return { id: 'telebirr-unknown-v1', baseConfidence: 0 };
  }
  if (
    context.hasAmount &&
    /\bDear\s+.+?\bYou\s+have\s+received\b/i.test(context.text) &&
    /\bpayment\s+from\b/i.test(context.text) &&
    /\btransaction\s+number\b/i.test(context.text)
  ) {
    return { id: 'telebirr-merchant-received-v1', baseConfidence: 0.62 };
  }
  if (context.hasAmount && /\byou\s+have\s+received\b/i.test(context.text)) {
    return { id: 'telebirr-received-from-v1', baseConfidence: 0.52 };
  }
  return { id: 'telebirr-generic-incoming-v1', baseConfidence: 0.44 };
}

export function parseTelebirrSms(
  sender: string,
  body: string,
  _receivedAt?: string | Date,
): TelebirrParsedSms {
  const originalSms = body;
  const text = normalizeText(body);
  const provider = findPaymentProvider('telebirr');
  const senderTrusted = provider ? isTrustedSender(provider, sender) : false;
  const rawSmsHash = createHash('sha256')
    .update(`${sender.trim().toUpperCase()}|${body.replace(/\s+/g, ' ').trim()}`)
    .digest('hex');

  const base = {
    providerId: 'telebirr' as const,
    providerName: 'Telebirr' as const,
    originalSms,
    parserVersion: TELEBIRR_PARSER_VERSION,
    senderTrusted,
    rawSmsHash,
  };

  if (!senderTrusted) {
    return {
      ...base,
      classification: 'UNKNOWN',
      transactionRef: null,
      amountEtb: null,
      currency: null,
      customerName: null,
      customerPhone: null,
      payerAccountMasked: null,
      receiverName: null,
      receiverAccount: null,
      transactionAt: null,
      transactionDate: null,
      transactionTimeUnknown: false,
      receiptUrl: null,
      parserTemplate: 'telebirr-unknown-v1',
      parserConfidence: 0,
      reason: 'UNTRUSTED_SENDER',
    };
  }

  const amountInfo = extractTelebirrAmount(text);
  let classification = classifyTelebirrSms(text);
  let reason: string | null = null;
  if (classification === 'OTP_ONLY') {
    reason = 'NOT_A_PAYMENT';
  } else if (classification === 'UNKNOWN' && /\b(?:received|credited)\b/i.test(text)) {
    reason = amountInfo ? 'AMBIGUOUS_PAYMENT_CUE' : 'NO_AMOUNT';
  } else if (classification === 'UNKNOWN') {
    reason =
      !amountInfo && /\b(?:payment|transaction|received|credited)\b/i.test(text)
        ? 'NO_AMOUNT'
        : 'UNKNOWN_TEMPLATE';
  }
  if (classification === 'INCOMING_PAYMENT' && !amountInfo) {
    classification = 'UNKNOWN';
    reason = 'NO_AMOUNT';
  }

  const transactionRef = extractTelebirrReference(text);
  const dateInfo = extractTelebirrDateInfo(text);
  const senderParty = extractSenderParty(text);
  const receiver = extractReceiver(text);
  const receiptUrl = extractReceiptUrl(originalSms);
  const customerPhone = senderParty.phone ?? extractPhoneToken(text);

  if (classification === 'INCOMING_PAYMENT' && dateInfo.invalid && reason == null) {
    reason = 'INVALID_DATE';
  }
  if (
    classification === 'INCOMING_PAYMENT' &&
    !dateInfo.invalid &&
    dateInfo.instant == null &&
    dateInfo.dateOnly == null &&
    reason == null
  ) {
    reason = 'MISSING_DATE';
  }
  if (classification === 'INCOMING_PAYMENT' && transactionRef == null && reason == null) {
    reason = 'MISSING_TRANSACTION_REFERENCE';
  }

  const template = chooseTemplate(classification, {
    text,
    hasAmount: amountInfo != null,
  });
  let confidence = template.baseConfidence;
  if (classification === 'INCOMING_PAYMENT') {
    if (amountInfo) confidence += 0.14;
    if (transactionRef) confidence += 0.1;
    if (dateInfo.instant != null || dateInfo.dateOnly != null) confidence += 0.08;
    if (senderParty.name || senderParty.phone || senderParty.payerAccountMasked) confidence += 0.08;
    if (receiver.name || receiver.account) confidence += 0.05;
    confidence += 0.04;
  }
  if (dateInfo.invalid) confidence -= 0.05;
  if (!dateInfo.invalid && dateInfo.instant == null && dateInfo.dateOnly == null) confidence -= 0.25;
  if (!transactionRef) confidence -= 0.04;
  confidence = Math.max(0, Math.min(0.99, Math.round(confidence * 100) / 100));

  return {
    ...base,
    classification,
    transactionRef,
    amountEtb: amountInfo?.amountEtb ?? null,
    currency: amountInfo?.currency ?? null,
    customerName: senderParty.name,
    customerPhone,
    payerAccountMasked: senderParty.payerAccountMasked,
    receiverName: receiver.name,
    receiverAccount: receiver.account,
    transactionAt: dateInfo.instant ? dateInfo.instant.toISOString() : null,
    transactionDate: dateInfo.dateOnly,
    transactionTimeUnknown: dateInfo.dateOnly != null,
    receiptUrl,
    parserTemplate: template.id,
    parserConfidence: confidence,
    reason,
  };
}

export const TELEBIRR_TEMPLATES_SUMMARY = [
  {
    id: 'telebirr-merchant-received-v1',
    description:
      'Merchant credit SMS: Dear <business> You have received ETB <amount> payment from <payer/masked phone> on <date time>. Your transaction number is <ref>.',
  },
  {
    id: 'telebirr-received-from-v1',
    description: 'Incoming credit SMS: You have received <amount> ETB from <payer> with Transaction ID/Ref.',
  },
  {
    id: 'telebirr-generic-incoming-v1',
    description: 'Other explicit incoming Telebirr credit phrasing with a valid amount.',
  },
  {
    id: 'telebirr-outgoing-transfer-v1',
    description: 'Outgoing/debit Telebirr transfers (never enters payment rewards).',
  },
  {
    id: 'telebirr-payment-reversal-v1',
    description: 'Reversed/refunded Telebirr transactions (never enters payment rewards).',
  },
  {
    id: 'telebirr-payment-failed-v1',
    description: 'Failed/declined/cancelled Telebirr transactions (never enters payment rewards).',
  },
  {
    id: 'telebirr-otp-only-v1',
    description: 'OTP/PIN/password only notifications (never enters payment rewards).',
  },
  {
    id: 'telebirr-unknown-v1',
    description: 'Unrecognized or ambiguous Telebirr messages (owner review queue only).',
  },
] as const;
