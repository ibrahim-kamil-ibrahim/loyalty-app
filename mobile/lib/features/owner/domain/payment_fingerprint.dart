import 'dart:convert';

import 'package:crypto/crypto.dart';

/// Deterministic, privacy-preserving identifier for a reference-less payment
/// SMS. Only this 64-character SHA-256 hex digest is sent to the backend; the
/// raw SMS body never leaves the device.
String buildPaymentSmsFingerprint({
  required String senderId,
  required String body,
}) {
  final normalizedSender = senderId.trim().toLowerCase();
  final normalizedBody = normalizeSmsBodyForFingerprint(body);
  final digest = sha256.convert(
    utf8.encode('wafa-payment-sms-v1\n$normalizedSender\n$normalizedBody'),
  );
  return digest.toString();
}

/// Case and whitespace normalization used before hashing so retries and
/// different phones produce the same fingerprint for the same broadcast SMS.
String normalizeSmsBodyForFingerprint(String body) => body
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .trim()
    .replaceAll(RegExp(r'\s+'), ' ')
    .toLowerCase();

/// True when the SMS contains a timestamp, balance or another unique value.
/// Without one, two genuine payments could have identical text; the backend
/// must keep such payments in manual review instead of auto-awarding them.
bool smsHasDistinctiveValue(String body) {
  final text = body.trim();
  if (text.isEmpty) return false;

  final timestampPatterns = <RegExp>[
    RegExp(r'\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}'),
    RegExp(
      r'\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\s*(?:at\s*)?\d{1,2}:\d{2}',
      caseSensitive: false,
    ),
    RegExp(
      r'\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\s+\d{1,2}:\d{2}',
      caseSensitive: false,
    ),
    RegExp(r'\b(?:time|at)\s*[:=]?\s*\d{1,2}:\d{2}', caseSensitive: false),
  ];
  if (timestampPatterns.any((pattern) => pattern.hasMatch(text))) return true;

  final balancePattern = RegExp(
    r'\b(?:balance|bal)\b[^.\n]{0,40}?(?:ETB|Birr|ብር)?\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?',
    caseSensitive: false,
  );
  if (balancePattern.hasMatch(text)) return true;

  // Long alphanumeric unique code containing letters and digits (e.g. FT...,
  // voucher or receipt sequence). Bare phone numbers/amounts are not unique
  // per payment; masked account numbers with '*' do not match.
  final uniqueCode = RegExp(r'\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{10,}\b');
  if (uniqueCode.hasMatch(text)) return true;

  // A labelled numeric code/voucher is also a distinguishing value.
  final labelledCode = RegExp(
    r'\b(?:code|voucher|receipt|serial|id|ref)\s*[:#=-]?\s*(?=[A-Z0-9-]*\d)[A-Z0-9-]{6,}\b',
    caseSensitive: false,
  );
  return labelledCode.hasMatch(text);
}
