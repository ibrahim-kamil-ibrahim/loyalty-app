import { formatAddisDate } from '../coin-engine/addis-time.js';
import {
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizePayerAccountMasked,
  normalizeTransactionRef,
} from './payment-utils.js';
import { parseEbirrSms } from './ebirr-sms-parser.js';
import { parseTelebirrSms } from './telebirr-sms-parser.js';

/**
 * OCR text is untrusted extraction input only. It never verifies or rewards a
 * payment by itself; the official receipt link must still be fetched and
 * parsed by the backend and compared with this extracted data.
 */
export type ReceiptOcrClassification =
  | 'INCOMING_PAYMENT'
  | 'OUTGOING_PAYMENT'
  | 'PAYMENT_REVERSAL'
  | 'PAYMENT_FAILED'
  | 'OTP_ONLY'
  | 'UNKNOWN';

export type ReceiptOcrExtraction = {
  providerId: string | null;
  classification: ReceiptOcrClassification;
  transactionRef: string | null;
  amountEtb: string | null;
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
  payerName: string | null;
  payerPhone: string | null;
  payerAccountMasked: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  receiverPhone: string | null;
  receiptUrl: string | null;
  parserTemplate: string | null;
  parserConfidence: number | null;
  reason: string | null;
};

const EMPTY_EXTRACTION: ReceiptOcrExtraction = {
  providerId: null,
  classification: 'UNKNOWN',
  transactionRef: null,
  amountEtb: null,
  transactionAt: null,
  transactionDate: null,
  transactionTimeUnknown: false,
  payerName: null,
  payerPhone: null,
  payerAccountMasked: null,
  receiverName: null,
  receiverAccount: null,
  receiverPhone: null,
  receiptUrl: null,
  parserTemplate: null,
  parserConfidence: null,
  reason: 'OCR_UNREADABLE',
};

const PROVIDER_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: 'telebirr', pattern: /\btelebirr\b|\btelebir\b|ethio\s*telecom/i },
  { id: 'ebirr', pattern: /\bebirr\b|\be-birr\b|\bkaafi\b/i },
  { id: 'coopay', pattern: /\bcoopay\b/i },
  { id: 'coop_oromia', pattern: /cooperative bank of oromia|oromia cooperative|\bcbo\b/i },
  { id: 'cbe', pattern: /\bcbe\b|commercial bank of ethiopia|cbe birr/i },
  { id: 'awash', pattern: /\bawash\b/i },
  { id: 'dashen', pattern: /\bdashen\b/i },
  { id: 'boa', pattern: /bank of abyssinia|\bboa\b/i },
  { id: 'wegagen', pattern: /\bwegagen\b/i },
  { id: 'zemen', pattern: /\bzemen\b/i },
  { id: 'hibret', pattern: /\bhibret\b|united bank/i },
  { id: 'bunna', pattern: /\bbunna\b/i },
  { id: 'berhan', pattern: /\bberhan\b/i },
  { id: 'enat', pattern: /\benat\b/i },
  { id: 'ahadu', pattern: /\bahadu\b/i },
  { id: 'siinqee', pattern: /\bsiinqee\b/i },
  { id: 'zamzam', pattern: /\bzamzam\b|\bzam zam\b/i },
];

const COOPAY_RAIL_PATTERN =
  /coopayebirr|ebirr[\s\-–—]*coopay|coopay[\s\-–—]*ebirr|receipt\.ebirr\.com\/coopay|\/coopay\/|\bcoopay\b[^\n]{0,80}\b(?:ref|confirmed|received|sent|etb)/i;

export function detectProviderFromOcrText(text: string): string | null {
  // COOPay runs on the EBirr rail and messages often contain "EBIRR" first.
  // Prefer COOPay when the message/URL clearly identifies COOPay.
  if (COOPAY_RAIL_PATTERN.test(text)) return 'coopay';
  let bestId: string | null = null;
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const { id, pattern } of PROVIDER_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    if (match.index < bestIndex) {
      bestIndex = match.index;
      bestId = id;
    }
  }
  return bestId;
}

function repairWrappedUrls(raw: string): string {
  let value = raw;
  const joinFragment = /(https?:\/\/[^\s"'<>]+)\s+(?=[./][A-Za-z0-9])/gi;
  const joinScheme = /(https?:\/\/)\s+(?=[A-Za-z0-9])/gi;
  const joinAfterSeparator = /(https?:\/\/[^\s"'<>]*[./_-])\s*\n\s*(?=[A-Za-z0-9])/gi;
  const joinPathLine = /(https?:\/\/[^\s"'<>]+)\s*\n\s*(?=\/)/gi;
  for (let pass = 0; pass < 10; pass++) {
    const next = value
      .replace(joinFragment, (_match, url: string) => url)
      .replace(joinScheme, (_match, scheme: string) => scheme)
      .replace(joinAfterSeparator, (_match, url: string) => url)
      .replace(joinPathLine, (_match, url: string) => url);
    if (next === value) break;
    value = next;
  }
  return value;
}

function cleanText(raw: string): string {
  return repairWrappedUrls(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim()
    .slice(0, 6000);
}

function extractReceiptUrl(text: string): string | null {
  const urls = text.match(/https:\/\/[^\s"'<>]+/gi) ?? [];
  const cleaned = urls
    .map((url) => url.replace(/[),.;]+$/g, ''))
    .filter((url) => !/onelink\.to|play\.google|apps\.apple/i.test(url));
  return cleaned[0] ?? null;
}

function cleanAmount(raw: string): string | null {
  const value = raw.trim().replace(/,/g, '');
  const normalized = normalizePaymentAmount(value);
  return normalized.ok ? normalized.amount : null;
}

function normalizedOcrAmount(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return cleanAmount(raw);
}

const NAME_STOP_WORDS = new Set([
  'account',
  'accounts',
  'bank',
  'banking',
  'app',
  'card',
  'cashier',
  'client',
  'customer',
  'details',
  'download',
  'help',
  'information',
  'merchant',
  'mobile',
  'more',
  'number',
  'payment',
  'please',
  'receipt',
  'receiver',
  'sender',
  'support',
  'thank',
  'thanks',
  'transaction',
  'unknown',
  'us',
  'wallet',
  'you',
  'your',
]);

function titleName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/^[^A-Za-z]+/, '')
    .replace(/[.,;:!?]+$/g, '')
    .trim();
  if (value.length < 2 || value.length > 120) return null;
  if (!/[A-Za-z]/.test(value)) return null;
  if (/^\d/.test(value)) return null;
  if (/[\d*#@_/\\]/.test(value)) return null;
  const lower = value.toLowerCase();
  if (NAME_STOP_WORDS.has(lower)) return null;
  if (lower.split(' ').every((word) => NAME_STOP_WORDS.has(word))) return null;
  if (/^(?:thank|please|dear|hello|hi)\b/.test(lower)) return null;
  return value;
}

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function isoFromAddisParts(
  year: number,
  month: number,
  day: number,
  hours: number,
  minutes: number,
  seconds: number,
): string | null {
  const addisAsUtc = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  if (Number.isNaN(addisAsUtc)) return null;
  return new Date(addisAsUtc - ADDIS_OFFSET_MS).toISOString();
}

function validDateOnly(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function parseTime(time: string | undefined): { h: number; m: number; s: number } | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?$/i.exec(time.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? '0');
  const meridiem = match[4]?.toUpperCase();
  if (meridiem === 'PM' && hours < 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return { h: hours, m: minutes, s: seconds };
}

function dateResult(
  year: number,
  month: number,
  day: number,
  time: string | undefined,
): { transactionAt: string | null; transactionDate: string | null; transactionTimeUnknown: boolean } | null {
  const dateOnly = validDateOnly(year, month, day);
  if (!dateOnly) return null;
  if (!time) {
    return { transactionAt: null, transactionDate: dateOnly, transactionTimeUnknown: true };
  }
  const parsedTime = parseTime(time);
  if (!parsedTime) return null;
  const iso = isoFromAddisParts(year, month, day, parsedTime.h, parsedTime.m, parsedTime.s);
  if (!iso) return null;
  return {
    transactionAt: iso,
    transactionDate: formatAddisDate(new Date(iso)),
    transactionTimeUnknown: false,
  };
}

function extractDateInfo(text: string): {
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
} {
  const timeToken = '(\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*(?:AM|PM))?)';

  const iso = new RegExp(
    `\\b(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:[ T]+${timeToken})?\\b`,
    'i',
  ).exec(text);
  if (iso) {
    const result = dateResult(Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[4]);
    if (result) return result;
  }

  const slash = new RegExp(
    `\\b(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4})(?:[ T,]+(?:at\\s+)?${timeToken})?\\b`,
    'i',
  ).exec(text);
  if (slash) {
    const yearRaw = slash[3];
    const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
    const result = dateResult(year, Number(slash[2]), Number(slash[1]), slash[4]);
    if (result) return result;
  }

  const dmy = new RegExp(
    `\\b(\\d{1,2})\\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Za-z]*\\.?\\s+(\\d{4})(?:[ T,]+(?:at\\s+)?${timeToken})?`,
    'i',
  ).exec(text);
  if (dmy) {
    const month = MONTHS[dmy[2].slice(0, 3).toLowerCase()];
    const result = dateResult(Number(dmy[3]), month, Number(dmy[1]), dmy[4]);
    if (result) return result;
  }

  const mdy = new RegExp(
    `\\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Za-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?:[ T,]+(?:at\\s+)?${timeToken})?`,
    'i',
  ).exec(text);
  if (mdy) {
    const month = MONTHS[mdy[1].slice(0, 3).toLowerCase()];
    const result = dateResult(Number(mdy[3]), month, Number(mdy[2]), mdy[4]);
    if (result) return result;
  }

  return { transactionAt: null, transactionDate: null, transactionTimeUnknown: false };
}

function extractReference(text: string): string | null {
  const patterns: RegExp[] = [
    /\b(?:transaction|txn|trx)\b\.?\s*(?:id|no\.?|number|ref(?:erence)?)?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\btrans(?:action)?\.\s*(?:id|no\.?|number|ref(?:erence)?)?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:ref(?:erence)?|rrn)\.?\s*(?:code|no\.?|number|id)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(?:id|identifier)\b\s*[:#=-]?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\b(FT[0-9][A-Z0-9]{5,30})\b/i,
    /[/\\]receipt[/\\]([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
    /\breceipt\s*(?:no\.?|number|id|#)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})/i,
  ];
  for (const pattern of patterns) {
    const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    let match: RegExpExecArray | null;
    while ((match = global.exec(text)) !== null) {
      if (!/\d/.test(match[1])) continue;
      const ref = normalizeTransactionRef(match[1]);
      if (ref) return ref;
    }
  }
  return null;
}

const OUTGOING_DIRECTION_PATTERNS: readonly RegExp[] = [
  /\byou\s+have\s+(?:successfully\s+)?(?:transferred|sent|paid|withdrawn)\b/i,
  /\byou\s+sent\b/i,
  /\byou\s+paid\b/i,
  /\bsent\s+(?:etb|birr)?\s*[0-9][0-9,.]*/i,
  /\btransferred\s+(?:etb|birr)?\s*[0-9][0-9,.]*/i,
  /\btransfer\s+money\b/i,
  /\btransaction\s+type\s*:\s*transfer\b/i,
  /\btransaction\s+to\s*:/i,
  /\bpayment\s+sent\b/i,
  /\b(?:paid|sent|transferred)\s+to\s+/i,
  /\bhas\s+been\s+debited\b/i,
  /\bdebited\s+(?:with|from|by)\b/i,
  /\bwithdrawn\b/i,
  /\bservice\s+charge\b/i,
  /\bairtime\b/i,
  /\bbill\s+payment\b/i,
  /[−-]\s*[0-9][0-9,.]*\s*\(?etb\b/i,
];

const INCOMING_DIRECTION_PATTERNS: readonly RegExp[] = [
  /\byou\s+have\s+received\b/i,
  /\byou\s+received\b/i,
  /\bhas\s+been\s+credited\b/i,
  /\bcredited\s+with\b/i,
  /\breceived\s+from\b/i,
  /\breceived\s+(?:etb|birr)?\s*[0-9][0-9,.]*/i,
  /\bcredited\s+to\b/i,
  /\bdeposited\s+(?:in|into|to)\b/i,
];

const FAILED_PATTERN = /\b(?:has\s+)?(?:failed|unsuccessful|declined|rejected|not\s+successful|not\s+completed)\b/i;
const REVERSED_PATTERN = /\b(?:reversed|reversal|refunded|chargeback)\b/i;
const OTP_PATTERN = /\b(?:verification\s+code|otp|one[- ]time\s+(?:password|code))\b/i;

export function classifyDirectionText(text: string): ReceiptOcrClassification {
  if (FAILED_PATTERN.test(text)) return 'PAYMENT_FAILED';
  if (REVERSED_PATTERN.test(text)) return 'PAYMENT_REVERSAL';
  if (OTP_PATTERN.test(text)) return 'OTP_ONLY';
  const outgoing = OUTGOING_DIRECTION_PATTERNS.some((pattern) => pattern.test(text));
  const incoming = INCOMING_DIRECTION_PATTERNS.some((pattern) => pattern.test(text));
  // Explicit outgoing evidence always wins so payer-side copies are rejected.
  if (outgoing) return 'OUTGOING_PAYMENT';
  if (incoming) return 'INCOMING_PAYMENT';
  return 'UNKNOWN';
}

function mergeClassification(
  providerClassification: ReceiptOcrClassification,
  text: string,
): ReceiptOcrClassification {
  if (
    providerClassification === 'PAYMENT_FAILED' ||
    providerClassification === 'PAYMENT_REVERSAL' ||
    providerClassification === 'OTP_ONLY'
  ) {
    return providerClassification;
  }
  const generic = classifyDirectionText(text);
  if (generic === 'PAYMENT_FAILED' || generic === 'PAYMENT_REVERSAL' || generic === 'OTP_ONLY') {
    return generic;
  }
  if (generic === 'OUTGOING_PAYMENT') return 'OUTGOING_PAYMENT';
  if (generic === 'INCOMING_PAYMENT') return 'INCOMING_PAYMENT';
  return providerClassification;
}

function extractExtractionFields(
  text: string,
): Omit<ReceiptOcrExtraction, 'providerId' | 'classification' | 'parserTemplate' | 'parserConfidence' | 'reason'> & {
  classification: ReceiptOcrClassification;
} {
  const withoutBalance =
    text.split(/\b(?:your\s+)?(?:current\s+|available\s+|new\s+)?balance(?:\s+is)?\b|\bbalance\s*[:=]/i)[0] ??
    text;
  const withoutCharges = withoutBalance
    .replace(
      /\b(?:service\s+charge|charge|fee|vat|tax|commission|discount)(?:\s*\([^)]*\))?\s*(?:of|=|:)?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*/gi,
      ' ',
    )
    .trim();

  const classification = classifyDirectionText(text);

  const amountMatch =
    /\b(?:received|credited(?:\s+with)?|debited(?:\s+with)?|transferred|deposited)\s+(?:ETB|Birr)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(
      withoutCharges,
    ) ??
    /\b(?:ETB|Birr)\s*[:#-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(withoutCharges);
  const amountEtb = amountMatch ? cleanAmount(amountMatch[1]) : null;

  const transactionRef = extractReference(text);

  const dear = /\bDear\s+([A-Za-z][A-Za-z.' -]{1,70})/i.exec(text);
  let receiverName: string | null = null;
  if (dear) {
    const cut = dear[1].split(
      /\b(?:you|your|has|have|account|from|to|on|at|with|by|for|received|credited)\b|[,.;\n]/i,
    )[0];
    receiverName = titleName(cut);
  }
  if (!receiverName) {
    const labelled = /\b(?:credited\s+to|received\s+by|receiver(?:\s+name)?|beneficiary|merchant)\s*[-:]?\s+([A-Za-z][A-Za-z.' -]{1,80})/i.exec(
      text,
    );
    if (labelled) {
      const cut = labelled[1].split(
        /\b(?:account|wallet|you|your|has|have|on|at|with|by|for|ref|transaction)\b|[,.;\n]/i,
      )[0];
      receiverName = titleName(cut);
    }
  }
  if (!receiverName) {
    const toAccount = /\bto\s+account\s+[0-9*Xx-]{4,40}\s*\(([^)]{2,80})\)/i.exec(text);
    if (toAccount) receiverName = titleName(toAccount[1]);
  }

  let receiverAccount: string | null = null;
  const receiverAccountPatterns: RegExp[] = [
    /\byour\s+account\s+([0-9*Xx-]{4,40})\s+(?:has\s+been\s+)?(?:credited|debited|received)/i,
    /\bto\s+(?:your\s+)?account\s+([0-9*Xx-]{4,40})/i,
    /\b(?:receiver|recipient|beneficiary|merchant)\s+account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx-]{4,40})/i,
    /\b(?:credited\s+to|deposited\s+(?:in|into|to))\s+(?:the\s+)?(?:account\s+)?([0-9*Xx-]{4,40})/i,
  ];
  for (const pattern of receiverAccountPatterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    receiverAccount = normalizeAccountIdentifier(match[1])?.masked ?? null;
    if (receiverAccount) break;
  }

  let payerName: string | null = null;
  let payerAccountMasked: string | null = null;
  const fromAccountThenName =
    /\bfrom\s+account\s+([0-9*Xx-]{4,40})\s*\(([^)]{2,120})\)/i.exec(text);
  const fromNameThenAccount =
    /\bfrom\s+([A-Za-z][A-Za-z .'-]{2,119}?)\s+(?:account|a\/c)\s+([0-9*Xx-]{4,40})/i.exec(text);
  const receivedFromNamePhone =
    /\b(?:received\s+from|from)\s+([A-Za-z][A-Za-z .'-]{2,100}?)\s*\(\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8}|[0-9*Xx-]{4,40})\s*\)/i.exec(
      text,
    );
  const fromNameOnly = /\bfrom\s+([A-Za-z][A-Za-z .'-]{2,119}?)(?:\.|,|\s+on\s+|\s+with\s+|\s+ref\b)/i.exec(
    text,
  );
  let resolvedPayerPhone: string | null = null;
  if (receivedFromNamePhone) {
    payerName = titleName(receivedFromNamePhone[1]);
    const token = receivedFromNamePhone[2];
    resolvedPayerPhone = normalizeCustomerPhone(token);
    if (!resolvedPayerPhone) {
      payerAccountMasked = normalizePayerAccountMasked(token);
    }
  } else if (fromAccountThenName) {
    payerAccountMasked = normalizePayerAccountMasked(fromAccountThenName[1]);
    payerName = titleName(fromAccountThenName[2]);
  } else if (fromNameThenAccount) {
    payerName = titleName(fromNameThenAccount[1]);
    payerAccountMasked = normalizePayerAccountMasked(fromNameThenAccount[2]);
  } else if (fromNameOnly && !/^account$/i.test(fromNameOnly[1].trim())) {
    payerName = titleName(fromNameOnly[1]);
  }
  const phoneMatch =
    /\bfrom\b[^.]{0,160}?\(?\b(\+?251[79]\d{8}|0[79]\d{8}|(?<!\d)[79]\d{8}(?!\d))\b\)?/i.exec(
      text,
    );
  const payerPhone =
    resolvedPayerPhone ?? (phoneMatch ? normalizeCustomerPhone(phoneMatch[1]) : null);

  const date = extractDateInfo(text);
  return {
    classification,
    transactionRef,
    amountEtb,
    transactionAt: date.transactionAt,
    transactionDate: date.transactionDate,
    transactionTimeUnknown: date.transactionTimeUnknown,
    payerName,
    payerPhone,
    payerAccountMasked,
    receiverName,
    receiverAccount,
    receiverPhone: null,
    receiptUrl: extractReceiptUrl(text),
  };
}

/**
 * Payer-side (customer outgoing) messages contain the sender in "Dear X" and
 * the payee in "to X (phone)" / "Transaction To: X". The incoming parsers
 * intentionally treat "Dear" as the receiver and "from" as the payer, so for
 * confirmed outgoing evidence we extract the opposite side explicitly.
 */
function extractOutgoingParties(text: string): {
  payerName: string | null;
  payerPhone: string | null;
  receiverName: string | null;
  receiverPhone: string | null;
} {
  let payerName: string | null = null;
  let payerPhone: string | null = null;
  const dear = /\bDear\s+([A-Za-z][A-Za-z .'-]{1,70}?)(?=\s+(?:you|your)\b|[,.;\n]|$)/i.exec(
    text,
  );
  if (dear && !/^(?:customer|client|user|member|valued)\b/i.test(dear[1].trim())) {
    payerName = titleName(dear[1].replace(/\s+/g, ' ').trim());
  }
  const explicitFrom = /\bfrom\s+([A-Za-z][A-Za-z .'-]{1,70}?)\s*\(\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8})\s*\)/i.exec(
    text,
  );
  if (explicitFrom) {
    payerName = payerName ?? titleName(explicitFrom[1].trim());
    payerPhone = normalizeCustomerPhone(explicitFrom[2]);
  }

  let receiverName: string | null = null;
  let receiverPhone: string | null = null;
  const toNamePhone =
    /\b(?:to|Transaction\s+To\s*:?)\s+([A-Za-z][A-Za-z .'-]{1,80}?)\s*\(\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8}|2519\*+[0-9]{4}|0[79]\d?\*+[0-9]{4})\s*\)/i.exec(
      text,
    );
  if (toNamePhone) {
    receiverName = titleName(toNamePhone[1].trim());
    receiverPhone =
      normalizeCustomerPhone(toNamePhone[2]) ??
      normalizeCustomerPhone(toNamePhone[2].replace(/\*/g, ''));
  }
  if (!receiverName) {
    const labelled = /\bTransaction\s+To\s*:\s*([^\n,;.]{2,80})/i.exec(text);
    if (labelled) receiverName = titleName(labelled[1].trim());
  }
  if (!receiverName) {
    const toName =
      /\b(?:sent|transferred|paid)\s+(?:ETB|Birr)?\s*[0-9][0-9,.]*(?:\s*(?:ETB|Birr))?\s+to\s+([A-Za-z][A-Za-z .'-]{1,80}?)(?=\s+(?:at|on|with|from)\b|[,.;\n]|\s*\()/i.exec(
        text,
      );
    if (toName) receiverName = titleName(toName[1].trim());
  }
  if (!receiverName) {
    const toToken =
      /\bto\s+([A-Za-z][A-Za-z .'-]{1,80}?)(?=\s+(?:at|on|with)\s+\d|[,.;\n]|$)/i.exec(text);
    if (toToken && !/^(?:account|your|the|my|our|wallet)\b/i.test(toToken[1].trim())) {
      receiverName = titleName(toToken[1].trim());
    }
  }
  return { payerName, payerPhone, receiverName, receiverPhone };
}

function extractTelebirrFields(text: string): ReceiptOcrExtraction {
  const parsed = parseTelebirrSms('Telebirr', text, new Date().toISOString());
  const classification = mergeClassification(parsed.classification, text);
  if (classification === 'OUTGOING_PAYMENT') {
    const outgoing = extractOutgoingParties(text);
    return {
      providerId: 'telebirr',
      classification,
      transactionRef: parsed.transactionRef,
      amountEtb: normalizedOcrAmount(parsed.amountEtb),
      transactionAt: parsed.transactionAt,
      transactionDate: parsed.transactionDate,
      transactionTimeUnknown: parsed.transactionTimeUnknown,
      payerName: outgoing.payerName ?? parsed.customerName,
      payerPhone: outgoing.payerPhone ?? null,
      payerAccountMasked: parsed.payerAccountMasked,
      receiverName: outgoing.receiverName ?? parsed.receiverName,
      receiverAccount: parsed.receiverAccount,
      receiverPhone: outgoing.receiverPhone,
      receiptUrl: parsed.receiptUrl ?? extractReceiptUrl(text),
      parserTemplate: parsed.parserTemplate,
      parserConfidence: parsed.parserConfidence,
      reason: parsed.reason,
    };
  }
  return {
    providerId: 'telebirr',
    classification,
    transactionRef: parsed.transactionRef,
    amountEtb: normalizedOcrAmount(parsed.amountEtb),
    transactionAt: parsed.transactionAt,
    transactionDate: parsed.transactionDate,
    transactionTimeUnknown: parsed.transactionTimeUnknown,
    payerName: parsed.customerName,
    payerPhone: normalizeCustomerPhone(parsed.customerPhone),
    payerAccountMasked: parsed.payerAccountMasked,
    receiverName: parsed.receiverName,
    receiverAccount: parsed.receiverAccount,
    receiverPhone: null,
    receiptUrl: parsed.receiptUrl ?? extractReceiptUrl(text),
    parserTemplate: parsed.parserTemplate,
    parserConfidence: parsed.parserConfidence,
    reason: parsed.reason,
  };
}

function extractEbirrFields(text: string): ReceiptOcrExtraction {
  const parsed = parseEbirrSms('EBIRR', text, new Date().toISOString());
  const classification = mergeClassification(parsed.classification, text);
  if (classification === 'OUTGOING_PAYMENT') {
    const outgoing = extractOutgoingParties(text);
    return {
      providerId: 'ebirr',
      classification,
      transactionRef: parsed.transactionRef,
      amountEtb: normalizedOcrAmount(parsed.amountEtb),
      transactionAt: parsed.transactionAt,
      transactionDate: parsed.transactionDate,
      transactionTimeUnknown: parsed.transactionTimeUnknown,
      payerName: outgoing.payerName ?? parsed.customerName,
      payerPhone: outgoing.payerPhone ?? null,
      payerAccountMasked: parsed.payerAccountMasked,
      receiverName: outgoing.receiverName ?? parsed.receiverName,
      receiverAccount: parsed.receiverAccount,
      receiverPhone: outgoing.receiverPhone,
      receiptUrl: parsed.receiptUrl ?? extractReceiptUrl(text),
      parserTemplate: parsed.parserTemplate,
      parserConfidence: parsed.parserConfidence,
      reason: parsed.reason,
    };
  }
  return {
    providerId: 'ebirr',
    classification,
    transactionRef: parsed.transactionRef,
    amountEtb: normalizedOcrAmount(parsed.amountEtb),
    transactionAt: parsed.transactionAt,
    transactionDate: parsed.transactionDate,
    transactionTimeUnknown: parsed.transactionTimeUnknown,
    payerName: parsed.customerName,
    payerPhone: normalizeCustomerPhone(parsed.customerPhone),
    payerAccountMasked: parsed.payerAccountMasked,
    receiverName: parsed.receiverName,
    receiverAccount: parsed.receiverAccount,
    receiverPhone: null,
    receiptUrl: parsed.receiptUrl ?? extractReceiptUrl(text),
    parserTemplate: parsed.parserTemplate,
    parserConfidence: parsed.parserConfidence,
    reason: parsed.reason,
  };
}

function extractCoopayFields(text: string): ReceiptOcrExtraction {
  const base = extractEbirrFields(text);
  return {
    ...base,
    providerId: 'coopay',
    parserTemplate: base.parserTemplate
      ? base.parserTemplate.replace(/^ebirr-/, 'coopay-')
      : 'coopay-ocr-1',
  };
}

export function extractReceiptFieldsFromOcr(
  rawText: string,
  providerHint?: string | null,
): ReceiptOcrExtraction {
  const text = cleanText(rawText ?? '');
  if (!text) return { ...EMPTY_EXTRACTION };
  const hint = providerHint?.trim().toLowerCase() || null;
  // Server-side detection wins over an app hint (e.g. COOPay text must not be
  // forced into generic EBirr).
  const providerId = detectProviderFromOcrText(text) ?? hint;
  if (providerId === 'telebirr') return extractTelebirrFields(text);
  if (providerId === 'coopay') return extractCoopayFields(text);
  if (providerId === 'ebirr') return extractEbirrFields(text);
  if (providerId) {
    const fields = extractExtractionFields(text);
    const usable = fields.classification === 'INCOMING_PAYMENT' && fields.amountEtb != null;
    return {
      ...fields,
      providerId,
      parserTemplate: `${providerId}-ocr-1`,
      parserConfidence: usable ? 0.9 : 0.5,
      reason: null,
    };
  }
  return {
    ...EMPTY_EXTRACTION,
    receiptUrl: extractReceiptUrl(text),
    reason: 'OCR_PROVIDER_UNKNOWN',
  };
}
