import { findPaymentProvider, isTrustedSender } from './payment-providers.js';
import { PAYMENT_REF_PATTERN } from './payment-utils.js';

/**
 * Configurable EBirr SMS parser.
 *
 * This is intentionally layered instead of one monolithic regex:
 *   1. normalization (Unicode, dashes, whitespace, case-insensitive views)
 *   2. classification (failure / reversal / outgoing / incoming / unknown)
 *   3. field extractors (amount, reference, phone, sender, receiver, date,
 *      receipt URL)
 *   4. ordered template registry + confidence scoring
 *
 * Extracted values are untrusted hints. The server's payment verification
 * gate still decides whether a payment may be verified/rewarded.
 */
export const EBIRR_PARSER_VERSION = 'ebirr-2';

export const EBIRR_TEMPLATE_IDS = [
  'ebirr-kaafi-ref-confirmed-v1',
  'ebirr-credited-account-v1',
  'ebirr-received-from-v1',
  'ebirr-generic-incoming-v1',
  'ebirr-outgoing-transfer-v1',
  'ebirr-payment-reversal-v1',
  'ebirr-payment-failed-v1',
  'ebirr-unknown-v1',
] as const;

export type EbirrTemplateId = (typeof EBIRR_TEMPLATE_IDS)[number];

export type EbirrSmsClassification =
  | 'INCOMING_PAYMENT'
  | 'OUTGOING_PAYMENT'
  | 'PAYMENT_REVERSAL'
  | 'PAYMENT_FAILED'
  | 'UNKNOWN';

export type EbirrParsedSms = {
  providerId: 'ebirr';
  providerName: 'Ebirr';
  classification: EbirrSmsClassification;
  transactionRef: string | null;
  amountEtb: string | null;
  currency: 'ETB' | null;
  customerName: string | null;
  customerPhone: string | null;
  payerAccountMasked: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
  receiptUrl: string | null;
  originalSms: string;
  parserVersion: string;
  parserTemplate: EbirrTemplateId;
  parserConfidence: number;
  reason: string | null;
  senderTrusted: boolean;
};

type DateInfo = {
  instant: Date | null;
  dateOnly: string | null;
  invalid: boolean;
};

const ETHIOPIAN_MOBILE_PATTERN = /^\+251[79]\d{8}$/;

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
  /\byou\s+sent\b/i,
  /\b(?:sent|transferred|paid)\s+(?:etb|birr)?\s*[0-9][0-9,.]*\s*(?:etb|birr)?\s+to\b/i,
  // EBirr KAAFI outgoing SMS orders the amount before "sent to" and may
  // include Charges/VAT clauses in between.
  /\b(?:etb|birr)\s*[0-9][0-9,.]*(?:\s*,?\s*charges?\s*[:=]?\s*(?:etb|birr)?\s*[0-9][0-9,.]*)?(?:\s*,?\s*vat\s*[:=]?\s*(?:etb|birr)?\s*[0-9][0-9,.]*)?\s+sent\s+to\s+(?!you\b)/i,
  /\bebirr[^a-z0-9]+(?:kaafi[^a-z0-9]+)?->/i,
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
  'ebirr',
  'etb',
  'kaafi',
  'merchant',
  'mobile',
  'number',
  'payment',
  'phone',
  'receiver',
  'recipient',
  'sender',
  'transfer',
  'unknown',
  'wallet',
]);

const INVALID_REFERENCE_WORDS = new Set([
  'SUCCESS',
  'FAILED',
  'COMPLETED',
  'PAYMENT',
  'RECEIVED',
  'CONFIRMED',
]);

function normalizeText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function classifyEbirrSms(body: string): EbirrSmsClassification {
  const text = normalizeText(body);
  if (!text) return 'UNKNOWN';
  if (matchesAny(text, FAILURE_PATTERNS)) return 'PAYMENT_FAILED';
  if (matchesAny(text, REVERSAL_PATTERNS)) return 'PAYMENT_REVERSAL';
  const outgoing = matchesAny(text, OUTGOING_PATTERNS);
  const incoming = matchesAny(text, INCOMING_PATTERNS);
  if (outgoing && incoming) return 'UNKNOWN';
  if (outgoing) return 'OUTGOING_PAYMENT';
  if (incoming) return 'INCOMING_PAYMENT';
  return 'UNKNOWN';
}

function normalizeAmount(raw: string): string | null {
  let value = raw.trim();
  if (value.includes(',') && value.includes('.')) {
    value = value.replace(/,/g, '');
  } else if (value.includes(',')) {
    const parts = value.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      value = `${parts[0]}.${parts[1]}`;
    } else {
      value = parts.join('');
    }
  }
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  if (Number(value) <= 0) return null;
  return value;
}

function stripNonTransactionAmounts(text: string): string {
  return text
    .replace(
      /\b(?:your\s+)?(?:new\s+|available\s+|current\s+)?(?:(?:a\/c|account|wallet)\s+)?balance(?:\s+is)?\s*[:=]?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*/gi,
      ' ',
    )
    .replace(
      /\b(?:service\s+charge|charge|fee|vat|tax|commission|discount|tip)(?:\s*\([^)]*\))?\s*(?:of|=|:)?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*/gi,
      ' ',
    );
}

export function extractEbirrAmount(body: string): { amountEtb: string; currency: 'ETB' } | null {
  const text = normalizeText(body);
  if (!/(?:ETB|Birr|ብር)/i.test(text)) return null;
  const working = stripNonTransactionAmounts(text);
  const number = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
  const patterns = [
    new RegExp(String.raw`\b(?:ETB|Birr|ብር)\s*[:#-]?\s*(${number})`, 'iu'),
    new RegExp(String.raw`(${number})\s*(?:ETB|Birr|ብር)\b`, 'iu'),
    new RegExp(
      String.raw`\b(?:received|credited|deposited|transferred|sent|paid|amount)\s*[:=-]?\s*(?:ETB|Birr)?\s*(${number})`,
      'iu',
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

export function extractEbirrReference(body: string): string | null {
  const text = normalizeText(body);
  const patterns = [
    /\b(?:transaction|txn|trx|trans|transfer)\s*\.?\s*(?:id|no\.?|number|ref(?:erence)?|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:ref(?:erence)?|rrn)\b\s*\.?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:transaction\s*id|tx\s*id)\b\s*[:#=-]?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    // EBirr KAAFI SMS often labels the transaction reference as "Id: ...".
    /\bid\b\s*[:#=-]\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      const ref = match[1].toUpperCase();
      if (!PAYMENT_REF_PATTERN.test(ref)) continue;
      if (!/\d/.test(ref)) continue;
      if (INVALID_REFERENCE_WORDS.has(ref)) continue;
      return ref;
    }
  }
  return null;
}

function normalizePhoneToken(raw: string): string | null {
  const digits = raw.trim().replace(/[^\d+]/g, '').replace(/^\+/, '');
  let normalized = '';
  if (digits.startsWith('251')) {
    normalized = `+${digits}`;
  } else if (digits.startsWith('0') && digits.length === 10) {
    normalized = `+251${digits.slice(1)}`;
  } else if (digits.length === 9) {
    normalized = `+251${digits}`;
  }
  return ETHIOPIAN_MOBILE_PATTERN.test(normalized) ? normalized : null;
}

function extractPhoneToken(text: string): string | null {
  const pattern = /(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])/g;
  for (const match of text.matchAll(pattern)) {
    const normalized = normalizePhoneToken(match[0]);
    if (normalized) return normalized;
  }
  return null;
}

function cleanName(raw: string): string | null {
  let value = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{M}.'’\- ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.'’\- ]+|[.'’\- ]+$/g, '');
  if (value.length < 2 || value.length > 80) return null;
  const tokens = value.split(' ').filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.every((token) => NAME_STOP_WORDS.has(token.toLowerCase().replace(/[.'’-]/g, '')))) {
    return null;
  }
  // Do not drop individual tokens: legitimate names can contain words such as
  // "Payment" or "Mobile" (e.g. "Payment Hotel"). Only reject all-generic names.
  if (value.length < 2 || !/\p{L}/u.test(value)) return null;
  return value;
}

function extractSenderParty(text: string): {
  name: string | null;
  phone: string | null;
  payerAccountMasked: string | null;
} {
  const startPattern = /\b(?:received\s+from|credited\s+from|paid\s+by|from)\s+/gi;
  for (const start of text.matchAll(startPattern)) {
    const tail = text.slice((start.index ?? 0) + start[0].length, (start.index ?? 0) + start[0].length + 180);
    const stop = /[.;\n]|,\s*(?:date|ref(?:erence)?|transaction|txn|trx|reason|phone|mobile)\b|\s+(?:to\s+(?:your|the|\d|\*)|on\s+\d|at\s+\d|date\b|ref(?:erence)?\b|transaction\b|txn\b|trx\b|via\b|reason\b)/i.exec(tail);
    let segment = (stop ? tail.slice(0, stop.index) : tail).trim();
    segment = segment.replace(/[,\s]+$/, '');
    if (!segment) continue;

    const phone = extractPhoneToken(segment);
    const parenthesized = [...segment.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim());
    const parenName = parenthesized
      .filter((value) => !extractPhoneToken(value) && /\p{L}/u.test(value))
      .map(cleanName)
      .find((value): value is string => value != null);
    const withoutPhones = segment
      .replace(/\([^)]*\)/g, ' ')
      .replace(/(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])/g, ' ')
      .replace(/\b(?:phone|mobile|number|account|wallet|ebirr|etb|birr)\b/gi, ' ');
    const outsideName = cleanName(withoutPhones);
    const name = outsideName ?? parenName ?? null;
    if (!name && !phone) continue;

    const accountMatch = /(?:from\s+)?account\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,31})/i.exec(segment);
    const payerAccount = accountMatch
      ? normalizeAccountToken(accountMatch[1], true)
      : normalizeAccountToken(
          /(?:^|\s)([0-9*Xx]{1,}[*Xx][0-9*Xx-]*)(?:\s|$)/.exec(segment)?.[1] ?? '',
          true,
        );
    return { name, phone, payerAccountMasked: payerAccount };
  }
  return { name: null, phone: null, payerAccountMasked: null };
}

function normalizeAccountToken(raw: string, requireMask = false): string | null {
  const value = raw.trim().replace(/[\s-]/g, '').replace(/[xX]/g, '*');
  if (!/^[0-9*]{4,64}$/.test(value)) return null;
  const digits = value.replace(/\*/g, '');
  if (digits.length < 4) return null;
  if (requireMask && !value.includes('*')) return null;
  return value;
}

function extractReceiver(text: string): { name: string | null; account: string | null } {
  const labelled = /\b(?:receiver(?:\s+name)?|beneficiary|merchant(?:\s+name)?|payee)\s*[:\-]\s*([^\n,;.]{2,80})/i.exec(text);
  if (labelled) {
    const name = cleanName(labelled[1]);
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      return { name, account: null };
    }
  }

  const toAccount = /\b(?:credited\s+to|deposited\s+(?:to|into)|to|into)\s+(?:your\s+|the\s+)?(?:ebirr\s+)?(?:wallet\s+)?account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})/i.exec(text);
  if (toAccount) {
    return { name: null, account: normalizeAccountToken(toAccount[1]) };
  }

  const namedAccount = /\b(?:credited\s+to|deposited\s+(?:to|into)|to|into)\s+([\p{L}][\p{L}\p{M}.'’\-]*(?:\s+[\p{L}][\p{L}\p{M}.'’\-]*){0,5})\s+(?:'s\s+)?(?:ebirr\s+)?(?:wallet\s+)?account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})/iu.exec(text);
  if (namedAccount) {
    const name = cleanName(namedAccount[1]);
    const account = normalizeAccountToken(namedAccount[2]);
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      return { name, account };
    }
    return { name: null, account };
  }

  const toNamed = /\bto\s+([\p{L}][\p{L}\p{M}.'’\-]*(?:\s+[\p{L}][\p{L}\p{M}.'’\-]*){0,5})\s+(?:account|wallet)\b/iu.exec(text);
  if (toNamed) {
    const name = cleanName(toNamed[1]);
    if (name && !/^(?:your|the|my|our|account|wallet)\b/i.test(name)) {
      return { name, account: null };
    }
  }

  const dear = /\bDear\s+([\p{L}][\p{L}\p{M}.'’\-]*(?:\s+[\p{L}][\p{L}\p{M}.'’\-]*){0,5})/iu.exec(text);
  if (dear) {
    let candidate = dear[1];
    const stop = /\s+(?:you\s+(?:have|received|got|sent|transferred)|has\s+been|have\s+been|from\b|to\b|for\b|on\b|at\b|with\b|via\b|account\b|wallet\b|amount\b|transaction\b|ref(?:erence)?\b).*/iu.exec(candidate);
    if (stop) candidate = candidate.slice(0, stop.index);
    const name = cleanName(candidate);
    if (name) return { name, account: null };
  }

  return { name: null, account: null };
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

function normalizeYear(raw: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return 0;
  if (raw.length <= 2) return value >= 70 ? 1900 + value : 2000 + value;
  return value;
}

function formatDateOnly(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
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
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) return null;
  if (ampm) {
    const marker = ampm.toUpperCase();
    if (marker === 'PM' && hour < 12) hour += 12;
    if (marker === 'AM' && hour === 12) hour = 0;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - 3 * 60 * 60 * 1000);
}

function parseTimeParts(
  hour: string | undefined,
  minute: string | undefined,
  second: string | undefined,
  ampm: string | undefined,
): {
  hour: string | null;
  minute: string | null;
  second: string | null;
  ampm: string | null;
} {
  if (hour == null || minute == null) {
    return { hour: null, minute: null, second: null, ampm: null };
  }
  return {
    hour,
    minute,
    second: second ?? null,
    ampm: ampm ?? null,
  };
}

export function extractEbirrDateInfo(body: string): DateInfo {
  const text = normalizeText(body);

  const iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b/i.exec(text);
  if (iso) {
    const year = Number.parseInt(iso[1], 10);
    const month = Number.parseInt(iso[2], 10);
    const day = Number.parseInt(iso[3], 10);
    const dateOnly = formatDateOnly(year, month, day);
    const time = parseTimeParts(iso[4], iso[5], iso[6], iso[7]);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (!time.hour) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, time.hour, time.minute, time.second, time.ampm);
    return instant ? { instant, dateOnly: null, invalid: false } : { instant: null, dateOnly: null, invalid: true };
  }

  const numeric = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b/i.exec(text);
  if (numeric) {
    const day = Number.parseInt(numeric[1], 10);
    const month = Number.parseInt(numeric[2], 10);
    const year = normalizeYear(numeric[3]);
    const dateOnly = formatDateOnly(year, month, day);
    const time = parseTimeParts(numeric[4], numeric[5], numeric[6], numeric[7]);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (!time.hour) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, time.hour, time.minute, time.second, time.ampm);
    return instant ? { instant, dateOnly: null, invalid: false } : { instant: null, dateOnly: null, invalid: true };
  }

  const monthNames = 'JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC';
  const mdy = new RegExp(
    String.raw`\b(${monthNames})[A-Za-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b`,
    'i',
  ).exec(text);
  if (mdy) {
    const month = monthNumber(mdy[1]);
    const day = Number.parseInt(mdy[2], 10);
    const year = normalizeYear(mdy[3]);
    const dateOnly = formatDateOnly(year, month, day);
    const time = parseTimeParts(mdy[4], mdy[5], mdy[6], mdy[7]);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (!time.hour) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, time.hour, time.minute, time.second, time.ampm);
    return instant ? { instant, dateOnly: null, invalid: false } : { instant: null, dateOnly: null, invalid: true };
  }

  const dmy = new RegExp(
    String.raw`\b(\d{1,2})\s+(${monthNames})[A-Za-z]*\s+(\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b`,
    'i',
  ).exec(text);
  if (dmy) {
    const day = Number.parseInt(dmy[1], 10);
    const month = monthNumber(dmy[2]);
    const year = normalizeYear(dmy[3]);
    const dateOnly = formatDateOnly(year, month, day);
    const time = parseTimeParts(dmy[4], dmy[5], dmy[6], dmy[7]);
    if (!dateOnly) return { instant: null, dateOnly: null, invalid: true };
    if (!time.hour) return { instant: null, dateOnly, invalid: false };
    const instant = addisToInstant(year, month, day, time.hour, time.minute, time.second, time.ampm);
    return instant ? { instant, dateOnly: null, invalid: false } : { instant: null, dateOnly: null, invalid: true };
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

type TemplateContext = {
  text: string;
  classification: EbirrSmsClassification;
  hasAmount: boolean;
  hasReference: boolean;
  hasDate: boolean;
  hasSenderParty: boolean;
  hasReceiverEvidence: boolean;
};

type EbirrTemplate = {
  id: EbirrTemplateId;
  baseConfidence: number;
  matches(context: TemplateContext): boolean;
};

const EBIRR_TEMPLATES: readonly EbirrTemplate[] = [
  {
    id: 'ebirr-kaafi-ref-confirmed-v1',
    baseConfidence: 0.55,
    matches: (c) =>
      /\bkaafi\b/i.test(c.text) &&
      /\bconfirmed\b/i.test(c.text) &&
      /\breceived\s+from\b/i.test(c.text) &&
      /\bref(?:erence)?\b/i.test(c.text),
  },
  {
    id: 'ebirr-credited-account-v1',
    baseConfidence: 0.55,
    matches: (c) =>
      c.hasAmount &&
      (/\bcredited\s+(?:to|with)\b/i.test(c.text) ||
        /\bhas\s+been\s+credited\b/i.test(c.text) ||
        /\bto\s+your\s+(?:ebirr\s+)?account\b/i.test(c.text) ||
        /\bdeposited\s+(?:to|into)\b/i.test(c.text)),
  },
  {
    id: 'ebirr-received-from-v1',
    baseConfidence: 0.5,
    matches: (c) =>
      c.hasAmount &&
      (/\breceived\s+from\b/i.test(c.text) ||
        (/\breceived\b/i.test(c.text) && /\bfrom\b/i.test(c.text))),
  },
  {
    id: 'ebirr-generic-incoming-v1',
    baseConfidence: 0.42,
    matches: (c) => c.classification === 'INCOMING_PAYMENT' && c.hasAmount,
  },
];

function chooseTemplate(
  classification: EbirrSmsClassification,
  context: Omit<TemplateContext, 'classification'>,
): { id: EbirrTemplateId; baseConfidence: number } {
  if (classification === 'OUTGOING_PAYMENT') {
    return { id: 'ebirr-outgoing-transfer-v1', baseConfidence: 0.5 };
  }
  if (classification === 'PAYMENT_REVERSAL') {
    return { id: 'ebirr-payment-reversal-v1', baseConfidence: 0.55 };
  }
  if (classification === 'PAYMENT_FAILED') {
    return { id: 'ebirr-payment-failed-v1', baseConfidence: 0.55 };
  }
  if (classification !== 'INCOMING_PAYMENT') {
    return { id: 'ebirr-unknown-v1', baseConfidence: 0 };
  }
  const fullContext: TemplateContext = { ...context, classification };
  const matched = EBIRR_TEMPLATES.find((template) => template.matches(fullContext));
  return matched
    ? { id: matched.id, baseConfidence: matched.baseConfidence }
    : { id: 'ebirr-unknown-v1', baseConfidence: 0 };
}

export function parseEbirrSms(
  sender: string,
  body: string,
  _receivedAt?: string | Date,
): EbirrParsedSms {
  const originalSms = body;
  const text = normalizeText(body);
  const provider = findPaymentProvider('ebirr');
  const senderTrusted = provider ? isTrustedSender(provider, sender) : false;
  const base = {
    providerId: 'ebirr' as const,
    providerName: 'Ebirr' as const,
    originalSms,
    parserVersion: EBIRR_PARSER_VERSION,
    senderTrusted,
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
      parserTemplate: 'ebirr-unknown-v1',
      parserConfidence: 0,
      reason: 'UNTRUSTED_SENDER',
    };
  }

  let classification = classifyEbirrSms(text);
  const amountInfo = extractEbirrAmount(text);
  let reason: string | null = null;
  if (classification === 'UNKNOWN' && /\breceived\b/i.test(text)) {
    reason = amountInfo ? 'AMBIGUOUS_PAYMENT_CUE' : 'NO_AMOUNT';
  } else if (classification === 'UNKNOWN') {
    reason = 'UNKNOWN_TEMPLATE';
  }
  if (classification === 'INCOMING_PAYMENT' && !amountInfo) {
    classification = 'UNKNOWN';
    reason = 'NO_AMOUNT';
  }

  const transactionRef = extractEbirrReference(text);
  const dateInfo = extractEbirrDateInfo(text);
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
  if (classification === 'INCOMING_PAYMENT' && !transactionRef && reason == null) {
    reason = 'MISSING_TRANSACTION_REFERENCE';
  }

  const context = {
    text,
    hasAmount: amountInfo != null,
    hasReference: transactionRef != null,
    hasDate: dateInfo.instant != null || dateInfo.dateOnly != null,
    hasSenderParty: Boolean(senderParty.name || senderParty.phone),
    hasReceiverEvidence: Boolean(receiver.name || receiver.account),
  };
  const template = chooseTemplate(classification, context);

  let confidence = template.baseConfidence;
  if (classification === 'INCOMING_PAYMENT') {
    if (context.hasAmount) confidence += 0.14;
    if (context.hasReference) confidence += 0.1;
    if (context.hasDate) confidence += 0.08;
    if (context.hasSenderParty) confidence += 0.08;
    if (context.hasReceiverEvidence) confidence += 0.05;
    confidence += 0.04;
  }
  if (dateInfo.invalid) confidence -= 0.05;
  if (!context.hasDate && !dateInfo.invalid) confidence -= 0.25;
  if (!context.hasReference) confidence -= 0.04;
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

export const EBIRR_TEMPLATES_SUMMARY = [
  {
    id: 'ebirr-kaafi-ref-confirmed-v1',
    description: 'EBirr KAAFI header + Ref + Confirmed + Received from + Date.',
  },
  {
    id: 'ebirr-credited-account-v1',
    description: 'Credited/deposited to an EBirr account, with optional receiver name/account.',
  },
  {
    id: 'ebirr-received-from-v1',
    description: 'Received from <name/phone> with ETB/Birr amount and optional ref/date.',
  },
  {
    id: 'ebirr-generic-incoming-v1',
    description: 'Other explicit incoming EBirr credit phrasing with a valid amount.',
  },
  {
    id: 'ebirr-outgoing-transfer-v1',
    description: 'Outgoing/debit EBirr transfers (never enters payment rewards).',
  },
  {
    id: 'ebirr-payment-reversal-v1',
    description: 'Reversed/refunded EBirr transactions (never enters payment rewards).',
  },
  {
    id: 'ebirr-payment-failed-v1',
    description: 'Failed/declined/cancelled EBirr transactions (never enters payment rewards).',
  },
  {
    id: 'ebirr-unknown-v1',
    description: 'Unrecognized or ambiguous EBirr messages (review queue only).',
  },
] as const;
