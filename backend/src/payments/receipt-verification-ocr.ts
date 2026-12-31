import { formatAddisDate } from '../coin-engine/addis-time.js';
import {
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizePayerAccountMasked,
  normalizeTransactionRef,
} from './payment-utils.js';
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
  receiptUrl: null,
  parserTemplate: null,
  parserConfidence: null,
  reason: 'OCR_UNREADABLE',
};

export function detectProviderFromOcrText(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\btelebirr\b|\btelebir\b/.test(lower)) return 'telebirr';
  if (/\bcbe\b|commercial bank of ethiopia|cbe birr/.test(lower)) return 'cbe';
  if (/\bebirr\b|\be-birr\b/.test(lower)) return 'ebirr';
  if (/\bcoopay\b/.test(lower)) return 'coopay';
  if (/\bawash\b/.test(lower)) return 'awash';
  if (/\bzamzam\b|\bzam zam\b/.test(lower)) return 'zamzam';
  return null;
}

function cleanText(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u00a0/g, ' ').trim().slice(0, 6000);
}

function extractFirstHttpsUrl(text: string): string | null {
  const match = /https:\/\/[^\s"'<>]+/i.exec(text);
  if (!match) return null;
  return match[0].replace(/[),.;]+$/g, '');
}

function cleanAmount(raw: string): string | null {
  const value = raw.trim().replace(/,/g, '');
  const normalized = normalizePaymentAmount(value);
  return normalized.ok ? normalized.amount : null;
}

function titleName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.replace(/\s+/g, ' ').replace(/[.,;:]+$/g, '').trim();
  if (value.length < 2 || value.length > 120) return null;
  if (!/[A-Za-z]/.test(value)) return null;
  if (/^(account|bank|customer|unknown|payment|transfer|transaction)$/i.test(value)) return null;
  return value;
}

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

function parseAddisDateTime(datePart: string, timePart: string | null): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!dateMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (timePart) {
    const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(timePart);
    if (!timeMatch) return null;
    hours = Number(timeMatch[1]);
    minutes = Number(timeMatch[2]);
    seconds = Number(timeMatch[3] ?? '0');
    if (hours > 23 || minutes > 59 || seconds > 59) return null;
  }
  const addisAsUtc = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  if (Number.isNaN(addisAsUtc)) return null;
  return new Date(addisAsUtc - ADDIS_OFFSET_MS).toISOString();
}

function extractCbeDate(text: string): {
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
} {
  const isoWithTime =
    /\b(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(text);
  if (isoWithTime) {
    const iso = parseAddisDateTime(isoWithTime[1], isoWithTime[2]);
    if (iso) {
      return {
        transactionAt: iso,
        transactionDate: formatAddisDate(new Date(iso)),
        transactionTimeUnknown: false,
      };
    }
  }
  const dayMonthYear =
    /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?\b/.exec(text);
  if (dayMonthYear) {
    const yearRaw = dayMonthYear[3];
    const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
    const datePart = `${year}-${dayMonthYear[2].padStart(2, '0')}-${dayMonthYear[1].padStart(2, '0')}`;
    const iso = parseAddisDateTime(datePart, dayMonthYear[4] ?? null);
    if (iso) {
      return {
        transactionAt: iso,
        transactionDate: formatAddisDate(new Date(iso)),
        transactionTimeUnknown: !dayMonthYear[4],
      };
    }
  }
  const isoDateOnly = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (isoDateOnly) {
    const iso = parseAddisDateTime(isoDateOnly[1], null);
    if (iso) {
      return {
        transactionAt: iso,
        transactionDate: formatAddisDate(new Date(iso)),
        transactionTimeUnknown: true,
      };
    }
  }
  return { transactionAt: null, transactionDate: null, transactionTimeUnknown: false };
}

function extractCbeFields(text: string): ReceiptOcrExtraction {
  const withoutBalance = text.split(/\b(?:your\s+)?current\s+balance\b|\bbalance\s+is\b/i)[0] ?? text;
  const outgoing =
    /\b(?:you have successfully transferred|transferred\s+(?:ETB|Birr)?\s*[0-9]|has been debited|debited\s+with|service charge|withdrawn|you have sent|paid\s+(?:ETB|Birr)?\s*[0-9])/i.test(
      text,
    );
  const incoming =
    /\b(?:you have received|has been credited|credited\s+with|received\s+(?:ETB|Birr)?\s*[0-9])/i.test(text);
  let classification: ReceiptOcrClassification = 'UNKNOWN';
  if (outgoing && !incoming) classification = 'OUTGOING_PAYMENT';
  else if (incoming) classification = 'INCOMING_PAYMENT';
  else if (/\b(?:reversed|reversal)\b/i.test(text)) classification = 'PAYMENT_REVERSAL';
  else if (/\b(?:failed|declined|unsuccessful)\b/i.test(text)) classification = 'PAYMENT_FAILED';

  const amountMatch =
    /\b(?:received|credited(?:\s+with)?|debited(?:\s+with)?|transferred)\s+(?:ETB|Birr)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(
      withoutBalance,
    ) ?? /\b(?:ETB|Birr)\s*[:#-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(withoutBalance);
  const amountEtb = amountMatch ? cleanAmount(amountMatch[1]) : null;

  const refMatch =
    /\b(?:transaction\s+ref(?:erence)?(?:\s+no\.?|\s+number)?|trans\.?\s*ref\.?\s*(?:no\.?)?|transfer\s+code|ref(?:erence)?(?:\s+no\.?|\s+number)?|txn?\s*(?:id|ref))\s*[:#-]?\s*([A-Z0-9][A-Z0-9_-]{3,39})/i.exec(
      text,
    ) ?? /\b(FT[A-Z0-9]{6,30})\b/i.exec(text);
  const transactionRef = refMatch ? normalizeTransactionRef(refMatch[1]) : null;

  let payerName: string | null = null;
  let payerAccountMasked: string | null = null;
  let payerPhone: string | null = null;
  const fromAccountThenName =
    /\bfrom\s+account\s+([0-9*Xx-]{4,40})\s*\(([^)]{2,120})\)/i.exec(text);
  const fromNameThenAccount =
    /\bfrom\s+([A-Za-z][A-Za-z .'-]{2,119}?)\s+(?:account|a\/c)\s+([0-9*Xx-]{4,40})/i.exec(text);
  const fromNameOnly = /\bfrom\s+([A-Za-z][A-Za-z .'-]{2,119}?)(?:\.|,|\s+on\s+|\s+with\s+|\s+ref\b)/i.exec(
    text,
  );
  if (fromAccountThenName) {
    payerAccountMasked = normalizePayerAccountMasked(fromAccountThenName[1]);
    payerName = titleName(fromAccountThenName[2]);
  } else if (fromNameThenAccount) {
    payerName = titleName(fromNameThenAccount[1]);
    payerAccountMasked = normalizePayerAccountMasked(fromNameThenAccount[2]);
  } else if (fromNameOnly && !/^account$/i.test(fromNameOnly[1].trim())) {
    payerName = titleName(fromNameOnly[1]);
  }
  const phoneMatch =
    /\bfrom\b[^.]{0,160}?\(?\b(\+?251[79]\d{8}|0[79]\d{8})\b\)?/i.exec(text);
  if (phoneMatch) payerPhone = normalizeCustomerPhone(phoneMatch[1]);

  const receiverAccountMatch =
    /\bto\s+(?:your\s+)?account\s+([0-9*Xx-]{4,40})/i.exec(text) ??
    /\byour\s+account\s+([0-9*Xx-]{4,40})\s+has\s+been\s+credited/i.exec(text);
  const receiverAccount = receiverAccountMatch
    ? normalizeAccountIdentifier(receiverAccountMatch[1])?.masked ?? null
    : null;
  let receiverName: string | null = null;
  const receiverNameMatch =
    /\bto\s+account\s+[0-9*Xx-]{4,40}\s*\(([^)]{2,120})\)/i.exec(text);
  if (receiverNameMatch) receiverName = titleName(receiverNameMatch[1]);

  const date = extractCbeDate(text);
  const confidence = amountEtb && classification === 'INCOMING_PAYMENT' && date.transactionDate ? 0.9 : 0.5;
  return {
    providerId: 'cbe',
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
    receiptUrl: extractFirstHttpsUrl(text),
    parserTemplate: 'cbe-ocr-1',
    parserConfidence: confidence,
    reason: null,
  };
}

function extractTelebirrFields(text: string): ReceiptOcrExtraction {
  const parsed = parseTelebirrSms('Telebirr', text, new Date().toISOString());
  return {
    providerId: 'telebirr',
    classification: parsed.classification,
    transactionRef: parsed.transactionRef,
    amountEtb: parsed.amountEtb,
    transactionAt: parsed.transactionAt,
    transactionDate: parsed.transactionDate,
    transactionTimeUnknown: parsed.transactionTimeUnknown,
    payerName: parsed.customerName,
    payerPhone: normalizeCustomerPhone(parsed.customerPhone),
    payerAccountMasked: parsed.payerAccountMasked,
    receiverName: parsed.receiverName,
    receiverAccount: parsed.receiverAccount,
    receiptUrl: parsed.receiptUrl ?? extractFirstHttpsUrl(text),
    parserTemplate: parsed.parserTemplate,
    parserConfidence: parsed.parserConfidence,
    reason: parsed.reason,
  };
}

export function extractReceiptFieldsFromOcr(
  rawText: string,
  providerHint?: string | null,
): ReceiptOcrExtraction {
  const text = cleanText(rawText ?? '');
  if (!text) return { ...EMPTY_EXTRACTION };
  const hint = providerHint?.trim().toLowerCase() || null;
  const providerId = hint ?? detectProviderFromOcrText(text);
  if (providerId === 'telebirr') return extractTelebirrFields(text);
  if (providerId === 'cbe') return extractCbeFields(text);
  return {
    ...EMPTY_EXTRACTION,
    providerId,
    receiptUrl: extractFirstHttpsUrl(text),
    reason: providerId ? 'OCR_PROVIDER_UNSUPPORTED' : 'OCR_PROVIDER_UNKNOWN',
  };
}
