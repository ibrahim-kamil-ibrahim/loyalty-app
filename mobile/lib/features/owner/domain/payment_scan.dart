import 'dart:convert';

import '../../../core/utils/phone.dart';
import 'ebirr_sms_parser.dart';
import 'payment_providers.dart';
import 'reference_ambiguity.dart';
import 'telebirr_sms_parser.dart';

/// Reference format accepted by the WAFA payments API.
final paymentRefPattern = RegExp(r'^[A-Z0-9][A-Z0-9_-]{3,39}$');
final paymentAmountPattern = RegExp(r'^\d{1,10}(\.\d{1,2})?$');

String? normalizeScanReference(String? raw) {
  if (raw == null) return null;
  final value = raw.trim().toUpperCase();
  if (value.isEmpty || !paymentRefPattern.hasMatch(value)) return null;
  return value;
}

class PaymentQrParseResult {
  const PaymentQrParseResult({this.reference, this.receiptLink, this.reason});

  final String? reference;

  /// Original http(s) receipt link from the QR payload (if any). It is passed
  /// to the backend as untrusted text; the app never opens or fetches it.
  final String? receiptLink;
  final String? reason;

  /// True only when a valid transaction reference was extracted.
  bool get found => reference != null;

  bool get hasReceiptLink => receiptLink != null;

  /// True when either a reference or a receipt link can be sent to WAFA.
  bool get hasResult => found || hasReceiptLink;
}

/// Extracts only a transaction reference from a receipt QR / pasted link.
///
/// Security (Decision F): this parser never performs network access, never
/// follows or opens a link, and never lifts amounts or customer data from a
/// QR payload. Anything that is not a valid reference is rejected.
abstract final class PaymentQrParser {
  static const _refKeys = <String>{
    'ref',
    'reference',
    'transactionref',
    'transaction_ref',
    'transactionreference',
    'transaction_reference',
    'txref',
    'tx_ref',
    'txid',
    'tx_id',
    'trxid',
    'trx_id',
    'txnid',
    'txn_id',
    'transactionid',
    'transaction_id',
    'paymentref',
    'payment_ref',
    'receipt',
    'receiptno',
    'receipt_no',
    'receiptnumber',
    'receipt_number',
    'rrn',
    'id',
  };

  static PaymentQrParseResult parse(String input) {
    final text = input.trim();
    if (text.isEmpty) {
      return const PaymentQrParseResult(reason: 'EMPTY_QR');
    }

    // URL-like payloads: parse locally only (never fetch).
    final uri = Uri.tryParse(text);
    if (uri != null && (uri.scheme == 'http' || uri.scheme == 'https') && uri.host.isNotEmpty) {
      final link = text;
      final fromQuery = _refFromQuery(uri.query);
      if (fromQuery != null) {
        return PaymentQrParseResult(reference: fromQuery, receiptLink: link);
      }
      final fragment = uri.fragment;
      final fragmentQuery = fragment.contains('?')
          ? fragment.substring(fragment.indexOf('?') + 1)
          : fragment;
      final fromFragment = _refFromQuery(fragmentQuery);
      if (fromFragment != null) {
        return PaymentQrParseResult(reference: fromFragment, receiptLink: link);
      }
      // Last path segment may itself be a reference (e.g. /receipt/FT123...).
      final segments = uri.pathSegments.where((s) => s.isNotEmpty).toList();
      for (final segment in segments.reversed.take(2)) {
        final ref = _validRef(segment);
        if (ref != null) {
          return PaymentQrParseResult(reference: ref, receiptLink: link);
        }
      }
      // Link without a recognizable reference still goes to backend review.
      return PaymentQrParseResult(
        receiptLink: link,
        reason: 'NO_REFERENCE_IN_LINK',
      );
    }

    // JSON payload (keys searched recursively, reference keys only).
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        final decoded = jsonDecode(text);
        final ref = _refFromJson(decoded, 0);
        if (ref != null) return PaymentQrParseResult(reference: ref);
        return const PaymentQrParseResult(reason: 'NO_REFERENCE_IN_QR');
      } catch (_) {
        // Fall through to text extraction.
      }
    }

    // Direct reference.
    final direct = _validRef(text);
    if (direct != null) return PaymentQrParseResult(reference: direct);

    // Key/value snippets such as "Ref: FT261229ABCD" or "ref=FT...".
    final labelled = BasePaymentParser.extractReference(text);
    final labelledRef = _validRef(labelled);
    if (labelledRef != null) return PaymentQrParseResult(reference: labelledRef);

    return const PaymentQrParseResult(reason: 'NO_REFERENCE_IN_QR');
  }

  static String? _refFromQuery(String query) {
    if (query.isEmpty) return null;
    for (final pair in query.split('&')) {
      final index = pair.indexOf('=');
      if (index <= 0) continue;
      final key = Uri.decodeQueryComponent(pair.substring(0, index)).toLowerCase();
      if (!_refKeys.contains(key)) continue;
      final value = Uri.decodeQueryComponent(
        pair.substring(index + 1).replaceAll('+', ' '),
      );
      final ref = _validRef(value);
      if (ref != null) return ref;
    }
    return null;
  }

  static String? _refFromJson(dynamic value, int depth) {
    if (depth > 4 || value == null) return null;
    if (value is Map) {
      for (final entry in value.entries) {
        final key = entry.key.toString().toLowerCase();
        if (_refKeys.contains(key) && (entry.value is String || entry.value is num)) {
          final ref = _validRef(entry.value.toString());
          if (ref != null) return ref;
        }
      }
      for (final entry in value.values) {
        final nested = _refFromJson(entry, depth + 1);
        if (nested != null) return nested;
      }
    } else if (value is List) {
      for (final item in value.take(20)) {
        final nested = _refFromJson(item, depth + 1);
        if (nested != null) return nested;
      }
    }
    return null;
  }

  static String? _validRef(String? raw) {
    final ref = normalizeScanReference(raw);
    if (ref == null) return null;
    if (!RegExp(r'\d').hasMatch(ref)) return null;
    return ref;
  }
}

class ReceiptOcrDraft {
  const ReceiptOcrDraft({
    this.providerId,
    this.transactionRef,
    this.amountEtb,
    this.transactionAt,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    this.payerName,
    this.payerPhone,
    this.payerAccountMasked,
    this.receiverName,
    this.receiverAccountMasked,
    this.receiptUrl,
    this.referenceAmbiguity,
    this.classification,
  });

  final String? providerId;
  final String? transactionRef;

  /// O/0 OCR ambiguity metadata. The raw reference is never silently corrected.
  final ReferenceAmbiguity? referenceAmbiguity;

  bool get referenceNeedsConfirmation => referenceAmbiguity != null;
  final String? amountEtb;
  final DateTime? transactionAt;

  /// Addis calendar date `YYYY-MM-DD` when OCR only found a date with no time.
  final String? transactionDate;
  final bool transactionTimeUnknown;
  final String? payerName;
  final String? payerPhone;
  final String? payerAccountMasked;
  final String? receiverName;
  final String? receiverAccountMasked;

  /// Official receipt link found in the OCR text (untrusted; backend fetches).
  final String? receiptUrl;

  /// INCOMING_PAYMENT | OUTGOING_PAYMENT | PAYMENT_FAILED | PAYMENT_REVERSAL |
  /// OTP_ONLY | UNKNOWN. Outgoing/debit evidence is rejected immediately.
  final String? classification;

  bool get isOutgoingOrDebit => classification == 'OUTGOING_PAYMENT';
}

final _outgoingDirectionPatterns = <RegExp>[
  RegExp(r'\byou\s+have\s+(?:successfully\s+)?(?:transferred|sent|paid|withdrawn)\b', caseSensitive: false),
  RegExp(r'\byou\s+sent\b', caseSensitive: false),
  RegExp(r'\byou\s+paid\b', caseSensitive: false),
  RegExp(r'\bsent\s+(?:etb|birr)?\s*[0-9][0-9,.]*', caseSensitive: false),
  RegExp(r'\btransferred\s+(?:etb|birr)?\s*[0-9][0-9,.]*', caseSensitive: false),
  RegExp(r'\btransfer\s+money\b', caseSensitive: false),
  RegExp(r'\btransaction\s+type\s*:\s*transfer\b', caseSensitive: false),
  RegExp(r'\btransaction\s+to\s*:', caseSensitive: false),
  RegExp(r'\bpayment\s+sent\b', caseSensitive: false),
  RegExp(r'\b(?:paid|sent|transferred)\s+to\s+', caseSensitive: false),
  RegExp(r'\bhas\s+been\s+debited\b', caseSensitive: false),
  RegExp(r'\bdebited\s+(?:with|from|by)\b', caseSensitive: false),
  RegExp(r'\bwithdrawn\b', caseSensitive: false),
  RegExp(r'\bservice\s+charge\b', caseSensitive: false),
  RegExp(r'\bairtime\b', caseSensitive: false),
  RegExp(r'\bbill\s+payment\b', caseSensitive: false),
  RegExp(r'[-\u2212]\s*[0-9][0-9,.]*\s*\(?etb\b', caseSensitive: false),
];

final _incomingDirectionPatterns = <RegExp>[
  RegExp(r'\byou\s+have\s+received\b', caseSensitive: false),
  RegExp(r'\byou\s+received\b', caseSensitive: false),
  RegExp(r'\bhas\s+been\s+credited\b', caseSensitive: false),
  RegExp(r'\bcredited\s+with\b', caseSensitive: false),
  RegExp(r'\breceived\s+from\b', caseSensitive: false),
  RegExp(r'\breceived\s+(?:etb|birr)?\s*[0-9][0-9,.]*', caseSensitive: false),
  RegExp(r'\bcredited\s+to\b', caseSensitive: false),
  RegExp(r'\bdeposited\s+(?:in|into|to)\b', caseSensitive: false),
];

/// Conservative direction classifier for untrusted OCR text. Explicit
/// outgoing/debit cues win so payer-side screenshots are rejected immediately.
String classifyPaymentTextDirection(String rawText) {
  final text = rawText.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (text.isEmpty) return 'UNKNOWN';
  if (RegExp(r'\b(?:has\s+)?(?:failed|unsuccessful|declined|rejected|not\s+successful|not\s+completed)\b', caseSensitive: false)
      .hasMatch(text)) {
    return 'PAYMENT_FAILED';
  }
  if (RegExp(r'\b(?:reversed|reversal|refunded|chargeback)\b', caseSensitive: false).hasMatch(text)) {
    return 'PAYMENT_REVERSAL';
  }
  if (RegExp(r'\b(?:verification\s+code|otp|one[- ]time\s+(?:password|code))\b', caseSensitive: false)
      .hasMatch(text)) {
    return 'OTP_ONLY';
  }
  if (_outgoingDirectionPatterns.any((pattern) => pattern.hasMatch(text))) {
    return 'OUTGOING_PAYMENT';
  }
  if (_incomingDirectionPatterns.any((pattern) => pattern.hasMatch(text))) {
    return 'INCOMING_PAYMENT';
  }
  return 'UNKNOWN';
}

/// Conservative on-device parser for receipt OCR text.
///
/// The result only pre-fills editable fields. It is untrusted input and never
/// stores or uploads the OCR text or the receipt image. Account numbers are
/// always reduced to a masked last-4 form before they leave the parser.
abstract final class PaymentReceiptOcrParser {
  static const _providerKeywords = <String, List<String>>{
    'telebirr': ['telebirr', 'telebir', 'ethio telecom'],
    'ebirr': ['ebirr'],
    'cbe': ['commercial bank of ethiopia', 'cbe birr', 'cbe'],
    'awash': ['awash'],
    'dashen': ['dashen'],
    'boa': ['bank of abyssinia'],
    'wegagen': ['wegagen'],
    'zemen': ['zemen'],
    'hibret': ['hibret'],
    'bunna': ['bunna'],
    'berhan': ['berhan'],
    'coop_oromia': ['cooperative bank of oromia', 'oromia cooperative'],
    'enat': ['enat'],
    'ahadu': ['ahadu'],
    'coopay': ['coopay'],
    'siinqee': ['siinqee'],
    'zamzam': ['zamzam'],
  };

  static ReceiptOcrDraft parse(String rawText) {
    final text = rawText.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
    if (text.isEmpty) return const ReceiptOcrDraft();
    final bounded = text.length > 6000 ? text.substring(0, 6000) : text;
    final providerId = _detectProvider(bounded);
    final classification = classifyPaymentTextDirection(bounded);
    // OCR often breaks a date/time, REF label or receipt URL with newlines or
    // repeated spaces. Repair wrapped URLs first, then extract transactional
    // fields from one normalized line.
    final repaired = _repairWrappedUrls(bounded);
    final compact = repaired.replaceAll(RegExp(r'[ \t\r\n]+'), ' ').trim();

    String? transactionRef = _validRef(BasePaymentParser.extractReference(compact));
    String? amountEtb = _extractAmount(compact);
    final genericDate = BasePaymentParser.extractDateInfo(compact);
    DateTime? transactionAt = genericDate.instant;
    String? transactionDate =
        transactionAt == null ? genericDate.dateOnly : null;
    if (providerId == 'ebirr') {
      transactionRef =
          _validRef(extractEbirrReference(compact)) ?? transactionRef;
      amountEtb = extractEbirrAmount(compact)?.amountEtb ?? amountEtb;
      final dateInfo = extractEbirrDateInfo(compact);
      if (dateInfo.instant != null) {
        transactionAt = dateInfo.instant;
        transactionDate = null;
      } else if (transactionAt == null && dateInfo.dateOnly != null) {
        transactionDate = dateInfo.dateOnly;
      }
    } else if (providerId == 'telebirr') {
      transactionRef =
          _validRef(extractTelebirrReference(compact)) ?? transactionRef;
      amountEtb = extractTelebirrAmount(compact)?.amountEtb ?? amountEtb;
      final dateInfo = extractTelebirrDateInfo(compact);
      if (dateInfo.instant != null) {
        transactionAt = dateInfo.instant;
        transactionDate = null;
      } else if (transactionAt == null && dateInfo.dateOnly != null) {
        transactionDate = dateInfo.dateOnly;
      }
    }
    final transactionTimeUnknown =
        transactionAt == null && transactionDate != null;

    return ReceiptOcrDraft(
      providerId: providerId,
      transactionRef: transactionRef,
      amountEtb: amountEtb,
      transactionAt: transactionAt,
      transactionDate: transactionDate,
      transactionTimeUnknown: transactionTimeUnknown,
      payerName: _extractPayerName(repaired),
      payerPhone: BasePaymentParser.extractPhone(compact),
      payerAccountMasked: _extractPayerAccount(repaired),
      receiverName: _extractReceiverName(repaired),
      receiverAccountMasked: _extractReceiverAccount(repaired),
      receiptUrl: BasePaymentParser.extractReceiptUrl(compact),
      referenceAmbiguity: analyzeReferenceAmbiguity(
        transactionRef,
        providerId: providerId ?? '',
      ),
      classification: classification,
    );
  }

  static String _repairWrappedUrls(String text) {
    var value = text;
    final joinFragment = RegExp(
      r'(https?://[^\s<>"\x27]+)\s+(?=[./][A-Za-z0-9])',
      caseSensitive: false,
    );
    final joinScheme = RegExp(
      r'(https?://)\s+(?=[A-Za-z0-9])',
      caseSensitive: false,
    );
    final joinAfterSeparator = RegExp(
      r'(https?://[^\s<>"\x27]*[./_-])\s*\n\s*(?=[A-Za-z0-9])',
      caseSensitive: false,
    );
    final joinPathLine = RegExp(
      r'(https?://[^\s<>"\x27]+)\s*\n\s*(?=/)',
      caseSensitive: false,
    );
    for (var pass = 0; pass < 10; pass++) {
      final next = value
          .replaceAllMapped(joinFragment, (match) => match.group(1)!)
          .replaceAllMapped(joinScheme, (match) => match.group(1)!)
          .replaceAllMapped(joinAfterSeparator, (match) => match.group(1)!)
          .replaceAllMapped(joinPathLine, (match) => match.group(1)!);
      if (next == value) break;
      value = next;
    }
    return value;
  }

  static final _coopayRailPattern = RegExp(
    r'coopayebirr|ebirr[\s\-–—]*coopay|coopay[\s\-–—]*ebirr|receipt\.ebirr\.com/coopay|/coopay/|\bcoopay\b[^\n]{0,80}\b(?:ref|confirmed|received|sent|etb)',
    caseSensitive: false,
  );

  static String? _detectProvider(String text) {
    // COOPay runs on the EBirr rail and its message often contains "EBIRR"
    // first; COOPay must win whenever the text/URL identifies COOPay.
    if (_coopayRailPattern.hasMatch(text)) return 'coopay';
    final normalized = text.toLowerCase();
    String? bestId;
    var bestIndex = 1 << 30;
    for (final entry in _providerKeywords.entries) {
      for (final keyword in entry.value) {
        final index = normalized.indexOf(keyword);
        if (index < 0) continue;
        // Prefer matches in the header/top of the receipt.
        final score = index < 200 ? index : index + 500;
        if (score < bestIndex) {
          bestIndex = score;
          bestId = entry.key;
        }
      }
    }
    return bestId;
  }

  static String? _validRef(String? raw) {
    final ref = normalizeScanReference(raw);
    if (ref == null) return null;
    if (!RegExp(r'\d').hasMatch(ref)) return null;
    return ref;
  }

  static String? _extractAmount(String text) {
    // Remove balance/fee clauses without discarding the rest of the line, so
    // balance-first and single-line receipts still yield the transaction amount.
    final source = text
        .replaceAll(
          RegExp(
            r'\b(?:your\s+)?(?:new\s+|available\s+|current\s+)?(?:(?:a/c|account|wallet)\s+)?balance(?:\s+is)?\s*[:=]?\s*(?:ETB|Birr|ብር)?\s*[0-9][0-9,.]*',
            caseSensitive: false,
          ),
          ' ',
        )
        .replaceAll(
          RegExp(
            r'\b(?:service\s+charge|charge|fee|vat|tax|commission|discount|tip)(?:\s*\([^)]*\))?\s*(?:of|=|:)?\s*(?:ETB|Birr|ብር)?\s*[0-9][0-9,.]*',
            caseSensitive: false,
          ),
          ' ',
        );
    final patterns = <RegExp>[
      RegExp(
        r'(?:total(?:\s+amount)?|amount|credited(?:\s+amount)?|received|transferred|paid)\s*(?:\(ETB\))?\s*[:#\-]?\s*(?:ETB|Birr|ብር)?\s*[:#\-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)',
        caseSensitive: false,
      ),
      RegExp(r'(?:ETB|Birr|ብር)\s*[:#-]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)', caseSensitive: false),
      RegExp(r'([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr|ብር)', caseSensitive: false),
    ];
    for (final pattern in patterns) {
      for (final match in pattern.allMatches(source)) {
        final normalized = _normalizeAmount(match.group(1)!);
        if (normalized != null) return normalized;
      }
    }
    return null;
  }

  static String? _normalizeAmount(String raw) {
    var value = raw.trim();
    if (value.contains(',') && value.contains('.')) {
      value = value.replaceAll(',', '');
    } else if (value.contains(',')) {
      final parts = value.split(',');
      if (parts.length == 2 && parts[1].length == 2) {
        value = '${parts[0]}.${parts[1]}';
      } else {
        value = parts.join();
      }
    }
    if (!paymentAmountPattern.hasMatch(value)) return null;
    final whole = value.split('.').first.replaceFirst(RegExp(r'^0+'), '');
    if ((whole.isEmpty ? '0' : whole) == '0') return null;
    return value;
  }

  static String? _cleanName(String raw) {
    var value = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
    value = value.replaceAll(RegExp(r'[\|]+'), ' ');
    // Inline receipts append the currency/account marker to the party name,
    // e.g. "TEST PAYER ETB-0000 for TEST OWNER ETB-1111".
    value = value.replaceAll(
      RegExp(r'\s+(?:ETB|BIRR|CBE|NBE)[-\s]?[0-9*Xx]{2,}\b.*$', caseSensitive: false),
      '',
    ).trim();
    value = value.replaceAll(
      RegExp(r'\s+(?:for|on|at|with|reason|transaction)\b.*$', caseSensitive: false),
      '',
    ).trim();
    value = value.replaceAll(RegExp(r'\s+(?:ETB|BIRR)\s*$', caseSensitive: false), '').trim();
    value = value.replaceAll(RegExp(r'[0-9+()*]{4,}.*$'), '').trim();
    value = value.replaceAll(RegExp(r'[.,;:!?\-]+$'), '').trim();
    if (value.length < 2 || value.length > 80) return null;
    if (!RegExp(r'[A-Za-z]').hasMatch(value)) return null;
    if (RegExp(r'^\d').hasMatch(value)) return null;
    const stop = {
      'account',
      'account number',
      'bank',
      'banking',
      'wallet',
      'mobile',
      'number',
      'customer',
      'client',
      'merchant',
      'business',
      'sender',
      'receiver',
      'transaction',
      'details',
      'receipt',
      'payment',
      'thank',
      'thanks',
      'you',
      'us',
      'app',
      'download',
      'please',
      'more',
      'information',
      'help',
      'support',
      'your account',
      'my account',
      'the account',
      'your wallet',
    };
    final lower = value.toLowerCase();
    if (stop.contains(lower)) return null;
    if (RegExp(r'^(?:your|you|the|my|our|account|wallet)\b').hasMatch(lower)) {
      return null;
    }
    return value;
  }

  /// Extracts an inline party clause such as
  /// `from TEST PAYER ETB-0000 for TEST OWNER ETB-1111 on ...`.
  static ({String? name, String? accountMasked}) _extractInlineParty(
    String text,
    String keyword,
  ) {
    final start = RegExp('\\b$keyword\\s+', caseSensitive: false).firstMatch(text);
    if (start == null) return (name: null, accountMasked: null);
    var segment = text.substring(start.end);
    final end = RegExp(
      r'\s+(?:for|to|on|at|with|reason|transaction|ref(?:erence)?|id|via)\b|[.;\n]',
      caseSensitive: false,
    ).firstMatch(segment);
    if (end != null) segment = segment.substring(0, end.start);
    segment = segment.trim();
    if (segment.isEmpty) return (name: null, accountMasked: null);

    String? accountMasked;
    var nameRaw = segment;
    final accountMatch = RegExp(
      r'^(.*?)(?:\s+(?:account(?:\s+no\.?|\s+number)?|acct|a/c))?\s+(?:(?:ETB|CBE|NBE)[-\s]?)?([0-9*Xx][0-9*Xx-]{3,39})\s*$',
      caseSensitive: false,
    ).firstMatch(segment);
    if (accountMatch != null) {
      final candidateName = accountMatch.group(1)!.trim();
      final masked = _maskAccount(accountMatch.group(2)!);
      if (masked != null &&
          candidateName.isNotEmpty &&
          RegExp(r'[A-Za-z]').hasMatch(candidateName)) {
        nameRaw = candidateName;
        accountMasked = masked;
      }
    }
    return (name: _cleanName(nameRaw), accountMasked: accountMasked);
  }

  static String? _lineValue(String text, RegExp label) {
    for (final line in text.split('\n')) {
      final trimmed = line.trim();
      final match = label.firstMatch(trimmed);
      if (match == null) continue;
      final value = match.group(1)?.trim();
      if (value != null && value.isNotEmpty) return value;
    }
    return null;
  }

  static String? _extractPayerName(String text) {
    final value = _lineValue(
      text,
      RegExp(
        r'^(?:from|payer(?:\s+name)?|sender(?:\s+name)?|paid\s+by|customer(?:\s+name)?)\s*[:\-]\s*(.+)$',
        caseSensitive: false,
      ),
    );
    if (value != null) {
      final cleaned = _cleanName(value);
      if (cleaned != null) return cleaned;
    }
    final inline = _extractInlineParty(text, 'from').name;
    if (inline != null) return inline;
    return _cleanNameOrNull(BasePaymentParser.extractName(text));
  }

  static String? _cleanNameOrNull(String? raw) {
    if (raw == null) return null;
    return _cleanName(raw);
  }

  static String? _extractReceiverName(String text) {
    final value = _lineValue(
      text,
      RegExp(
        r'^(?:to|receiver(?:\s+name)?|merchant(?:\s+name)?|beneficiary|payee|credited\s+to|received\s+by)\s*[:\-]\s*(.+)$',
        caseSensitive: false,
      ),
    );
    if (value != null) {
      // A receiver line may contain "Name - account 1234"; keep just the name.
      final cleaned = _cleanName(value.split(RegExp(r'\s[-|]\s')).first);
      if (cleaned != null) return cleaned;
    }
    // Prefer explicit greeting/label extraction (e.g. "Dear <business>")
    // before generic "for <...>" clauses that can match marketing text such
    // as "Thank you for banking with us".
    final base = _cleanNameOrNull(BasePaymentParser.extractReceiverName(text));
    if (base != null) return base;
    final forParty = _extractInlineParty(text, 'for');
    if (forParty.name != null) return forParty.name;
    final toParty = _extractInlineParty(text, 'to');
    if (toParty.name != null) return toParty.name;
    return null;
  }

  static String? _maskAccount(String token) {
    final value = token.trim().replaceAll(RegExp(r'[\s-]'), '').replaceAll(RegExp('[xX]'), '*');
    if (!RegExp(r'^[0-9*]{4,64}$').hasMatch(value)) return null;
    final digits = value.replaceAll('*', '');
    if (digits.length < 4) return null;
    if (value.contains('*')) return value;
    return '****${digits.substring(digits.length - 4)}';
  }

  static String? _extractPayerAccount(String text) {
    final labelled = _lineValue(
      text,
      RegExp(
        r'^(?:payer|sender|from)(?:\s+account)?(?:\s+no\.?|\s+number)?\s*[:#\-]\s*([0-9][0-9*Xx\s-]{3,40})$',
        caseSensitive: false,
      ),
    );
    if (labelled != null) {
      final masked = _maskAccount(labelled);
      if (masked != null) return masked;
    }
    final inline = _extractInlineParty(text, 'from').accountMasked;
    if (inline != null) return inline;
    final fromMasked = BasePaymentParser.extractPayerAccountMasked(text);
    return fromMasked == null ? null : _maskAccount(fromMasked);
  }

  static String? _extractReceiverAccount(String text) {
    final lines = text.split('\n').map((l) => l.trim()).toList();
    final receiverLabel = RegExp(
      r'^(?:to|receiver|merchant|beneficiary|payee|credited\s+to)\b',
      caseSensitive: false,
    );
    final accountLabel = RegExp(
      r'^(?:receiver|merchant|beneficiary|payee)?\s*account(?:\s+no\.?|\s+number)?\s*[:#\-]\s*([0-9][0-9*Xx\s-]{3,40})$',
      caseSensitive: false,
    );
    var receiverSeen = false;
    for (final line in lines) {
      if (receiverLabel.hasMatch(line)) {
        receiverSeen = true;
        final inline = accountLabel.firstMatch(line);
        if (inline != null) {
          final masked = _maskAccount(inline.group(1)!);
          if (masked != null) return masked;
        }
        final token = RegExp(r'[0-9][0-9*Xx-]{3,39}').firstMatch(line);
        if (token != null) {
          final masked = _maskAccount(token.group(0)!);
          if (masked != null) return masked;
        }
        continue;
      }
      if (receiverSeen) {
        final match = accountLabel.firstMatch(line);
        if (match != null) {
          final masked = _maskAccount(match.group(1)!);
          if (masked != null) return masked;
        }
        if (line.isEmpty || line.toLowerCase().contains('phone')) break;
      }
    }
    final forParty = _extractInlineParty(text, 'for');
    if (forParty.accountMasked != null) return forParty.accountMasked;
    final toParty = _extractInlineParty(text, 'to');
    if (toParty.accountMasked != null) return toParty.accountMasked;
    final base = BasePaymentParser.extractReceiverAccount(text);
    return base == null ? null : _maskAccount(base);
  }

  /// Normalizes a phone entered/extracted by OCR to E.164 when valid.
  static String? normalizePhoneIfValid(String? raw) {
    if (raw == null || raw.trim().isEmpty) return null;
    final normalized = normalizePhone(raw);
    return ethiopianPhonePattern.hasMatch(normalized) ? normalized : null;
  }
}
