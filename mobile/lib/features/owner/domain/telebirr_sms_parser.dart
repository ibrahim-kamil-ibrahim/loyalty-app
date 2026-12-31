import '../../../core/utils/phone.dart';
import 'payment_fingerprint.dart';
import 'payment_models.dart';

/// Dedicated Telebirr SMS parser.
///
/// Telebirr templates are parsed independently from EBirr. Extracted values are
/// untrusted detection hints only; the WAFA server independently verifies every
/// payment and calculates rewards.
const telebirrParserVersion = 'telebirr-2';

const telebirrTemplateIds = <String>[
  'telebirr-merchant-received-v1',
  'telebirr-received-from-v1',
  'telebirr-generic-incoming-v1',
  'telebirr-outgoing-transfer-v1',
  'telebirr-payment-reversal-v1',
  'telebirr-payment-failed-v1',
  'telebirr-otp-only-v1',
  'telebirr-unknown-v1',
];

const telebirrSupportedTemplateSummary = <Map<String, String>>[
  {
    'id': 'telebirr-merchant-received-v1',
    'description':
        'Merchant credit SMS: Dear <business> You have received ETB <amount> payment from <payer/masked phone> on <date time>. Your transaction number is <ref>.',
  },
  {
    'id': 'telebirr-received-from-v1',
    'description':
        'Incoming credit SMS: You have received <amount> ETB from <payer> with Transaction ID/Ref.',
  },
  {
    'id': 'telebirr-generic-incoming-v1',
    'description': 'Other explicit incoming Telebirr credit phrasing with a valid amount.',
  },
  {
    'id': 'telebirr-outgoing-transfer-v1',
    'description': 'Outgoing/debit Telebirr transfers (never enters payment rewards).',
  },
  {
    'id': 'telebirr-payment-reversal-v1',
    'description': 'Reversed/refunded Telebirr transactions (never enters payment rewards).',
  },
  {
    'id': 'telebirr-payment-failed-v1',
    'description': 'Failed/declined/cancelled Telebirr transactions (never enters payment rewards).',
  },
  {
    'id': 'telebirr-otp-only-v1',
    'description': 'OTP/PIN/password only notifications (never enters payment rewards).',
  },
  {
    'id': 'telebirr-unknown-v1',
    'description': 'Unrecognized or ambiguous Telebirr messages (owner review queue only).',
  },
];

class TelebirrParsedMessage {
  const TelebirrParsedMessage({
    required this.classification,
    required this.originalSms,
    required this.parserTemplate,
    required this.parserConfidence,
    required this.rawSmsHash,
    this.transactionRef,
    this.amountEtb,
    this.currency,
    this.customerName,
    this.customerPhone,
    this.payerAccountMasked,
    this.receiverName,
    this.receiverAccount,
    this.transactionAt,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    this.receiptUrl,
    this.reason,
    this.senderTrusted = true,
  });

  final PaymentSmsClassification classification;
  final String? transactionRef;
  final String? amountEtb;
  final String? currency;
  final String? customerName;
  final String? customerPhone;
  final String? payerAccountMasked;
  final String? receiverName;
  final String? receiverAccount;
  final DateTime? transactionAt;
  final String? transactionDate;
  final bool transactionTimeUnknown;
  final String? receiptUrl;
  final String originalSms;
  final String parserTemplate;
  final double parserConfidence;
  final String? reason;
  final bool senderTrusted;
  final String rawSmsHash;

  bool get isIncomingPayment => classification == PaymentSmsClassification.incomingPayment;
}

const _telebirrSenderAliases = ['telebirr', '127'];

bool isTrustedTelebirrSender(String sender) {
  final lower = sender.trim().toLowerCase();
  if (lower.isEmpty) return false;
  return _telebirrSenderAliases.any(lower.contains);
}

String _normalizeText(String raw) => raw
    .replaceAll(RegExp(r'[\u2013\u2014\u2212]'), '-')
    .replaceAll(RegExp(r'[\u2018\u2019]'), "'")
    .replaceAll(RegExp(r'[\u201C\u201D]'), '"')
    .replaceAll('\u00a0', ' ')
    .replaceAll(RegExp(r'[ \t\f\v]+'), ' ')
    .replaceAll(RegExp(r'\s*\n\s*'), ' ')
    .trim();

final _otpPattern = RegExp(
  r'\b(?:otp|one[\s-]?time|verification\s*code|verify\s*code|password|passcode|pin)\b',
  caseSensitive: false,
);
final _otpDisclaimerPattern = RegExp(
  r"(?:do\s+not|don'?t|never)\s+share.{0,40}\b(?:otp|pin|password|passcode)\b",
  caseSensitive: false,
);
final _failurePatterns = <RegExp>[
  RegExp(
    r'\b(?:payment|transaction|transfer|purchase)\s+(?:has\s+)?(?:failed|been\s+declined|been\s+rejected|was\s+unsuccessful)\b',
    caseSensitive: false,
  ),
  RegExp(r'\b(?:failed|unsuccessful|declined|rejected|cancell?ed|incomplete)\b', caseSensitive: false),
  RegExp(r'\bnot\s+(?:successful|completed|processed)\b', caseSensitive: false),
  RegExp(r'\binsufficient\s+(?:balance|funds?)\b', caseSensitive: false),
];
final _reversalPatterns = <RegExp>[
  RegExp(r'\brevers(?:al|ed)\b', caseSensitive: false),
  RegExp(r'\bhas\s+been\s+refunded\b', caseSensitive: false),
  RegExp(r'\brefund(?:ed)?\b', caseSensitive: false),
  RegExp(r'\bchargeback\b', caseSensitive: false),
  RegExp(r'\btransaction\s+(?:has\s+been\s+)?returned\b', caseSensitive: false),
];
final _outgoingPatterns = <RegExp>[
  RegExp(
    r'\byou\s+have\s+(?:successfully\s+)?(?:sent|paid|transferred|withdrawn)\b',
    caseSensitive: false,
  ),
  RegExp(
    r'\b(?:sent|transferred|paid)\s+(?:etb|birr)?\s*[0-9][0-9,.]*\s*(?:etb|birr)?\s+to\b',
    caseSensitive: false,
  ),
  RegExp(
    r'\b(?:etb|birr)\s*[0-9][0-9,.]*\s+(?:has\s+been\s+)?(?:debited|withdrawn|sent|transferred|paid)\b',
    caseSensitive: false,
  ),
  RegExp(r'\bdebited\s+(?:from|with|your)\b', caseSensitive: false),
  RegExp(r'\bwithdrawal\b', caseSensitive: false),
  RegExp(r'\bairtime\b', caseSensitive: false),
  RegExp(r'\bbill\s+payment\b', caseSensitive: false),
];
final _incomingPatterns = <RegExp>[
  RegExp(r'\breceived\s+from\b', caseSensitive: false),
  RegExp(r'\byou\s+have\s+received\b', caseSensitive: false),
  RegExp(
    r'\b(?:etb|birr)\s*[0-9][0-9,.]*\s*(?:has\s+been\s+)?(?:received|credited|deposited)\b',
    caseSensitive: false,
  ),
  RegExp(r'\breceived\s+(?:etb|birr)\b', caseSensitive: false),
  RegExp(r'\b(?:credited|deposited)\s+(?:to|into|with)\b', caseSensitive: false),
  RegExp(r'\bpayment\s+(?:of\s+.+?\s+)?received\b', caseSensitive: false),
  RegExp(r'\bhas\s+been\s+credited\b', caseSensitive: false),
  RegExp(r'\btransferred\s+to\s+you\b', caseSensitive: false),
];

const _nameStopWords = <String>{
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
};

const _invalidReferenceWords = <String>{
  'SUCCESS',
  'SUCCESSFUL',
  'FAILED',
  'COMPLETED',
  'PAYMENT',
  'RECEIVED',
  'CONFIRMED',
};

const _letter = r'A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u1200-\u137F';
const _nameToken = '[$_letter][$_letter.\'\u2019-]*';
const _nameSequence = '$_nameToken(?:\\s+$_nameToken){0,5}';

String? _normalizeAmount(String raw) {
  var value = raw.trim();
  if (value.contains(',') && value.contains('.')) {
    value = value.replaceAll(',', '');
  } else if (value.contains(',')) {
    final parts = value.split(',');
    if (parts.length == 2 && parts[1].length <= 2) {
      value = '${parts[0]}.${parts[1]}';
    } else {
      value = parts.join();
    }
  }
  if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(value)) return null;
  if ((double.tryParse(value) ?? 0) <= 0) return null;
  return value;
}

String _stripNonTransactionAmounts(String text) => text
    .replaceAll(
      RegExp(
        r'\b(?:your\s+)?(?:current\s+)?balance(?:\s+is)?\s*[:=]?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*',
        caseSensitive: false,
      ),
      ' ',
    )
    .replaceAll(
      RegExp(
        r'\b(?:service\s+charge|charge|fee|vat|tax|commission|discount|tip)(?:\s*\([^)]*\))?\s*(?:of|=|:)?\s*(?:ETB|Birr)?\s*[0-9][0-9,.]*',
        caseSensitive: false,
      ),
      ' ',
    );

({String amountEtb, String currency})? extractTelebirrAmount(String body) {
  final text = _normalizeText(body);
  if (!RegExp(r'(?:ETB|Birr|\u1265\u122D)', caseSensitive: false).hasMatch(text)) return null;
  final working = _stripNonTransactionAmounts(text);
  const number = r'(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)';
  final patterns = <RegExp>[
    RegExp('\\b(?:ETB|Birr|\\u1265\\u122D)\\s*[:#-]?\\s*($number)', caseSensitive: false),
    RegExp('($number)\\s*(?:ETB|Birr|\\u1265\\u122D)\\b', caseSensitive: false),
    RegExp(
      '\\b(?:received|credited|deposited|transferred|sent|paid|amount)\\s*[:=-]?\\s*(?:ETB|Birr)?\\s*($number)',
      caseSensitive: false,
    ),
  ];
  for (final pattern in patterns) {
    final match = pattern.firstMatch(working);
    if (match == null) continue;
    final amountEtb = _normalizeAmount(match.group(1)!);
    if (amountEtb != null) return (amountEtb: amountEtb, currency: 'ETB');
  }
  return null;
}

String? extractTelebirrReference(String body) {
  final text = _normalizeText(body);
  final patterns = <RegExp>[
    RegExp(
      r'\btransaction\s*\.?\s*(?:id|no\.?|number|ref(?:erence)?|code|rrn)\s*(?:no\.?|number|id)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})',
      caseSensitive: false,
    ),
    RegExp(
      r'\b(?:txn|trx|trans|transfer)\s*\.?\s*(?:id|no\.?|number|ref(?:erence)?|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})',
      caseSensitive: false,
    ),
    RegExp(
      r'\b(?:ref(?:erence)?|rrn)\b\s*\.?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})',
      caseSensitive: false,
    ),
    RegExp(
      r'\breceipt\s*(?:no\.?|number|id|#)?\s*(?:is|[:#=-])?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,39})',
      caseSensitive: false,
    ),
  ];
  for (final pattern in patterns) {
    final match = pattern.firstMatch(text);
    if (match == null) continue;
    final ref = match.group(1)!.toUpperCase();
    if (!RegExp(r'^[A-Z0-9][A-Z0-9_-]{3,39}$').hasMatch(ref)) continue;
    if (!RegExp(r'\d').hasMatch(ref)) continue;
    if (_invalidReferenceWords.contains(ref)) continue;
    return ref;
  }
  return null;
}

String? _normalizePhoneToken(String raw) {
  final normalized = normalizePhone(raw);
  return RegExp(r'^\+251[79]\d{8}$').hasMatch(normalized) ? normalized : null;
}

String? _extractPhoneToken(String text) {
  final pattern = RegExp(r'(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])');
  for (final match in pattern.allMatches(text)) {
    final normalized = _normalizePhoneToken(match.group(0)!);
    if (normalized != null) return normalized;
  }
  return null;
}

String? _cleanName(String raw) {
  var value = raw
      .replaceAll(RegExp(r'\([^)]*\)'), ' ')
      .replaceAll(RegExp('[^$_letter.\'\u2019\\- ]+'), ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim()
      .replaceAll(RegExp(r"^[.'\u2019\- ]+|[.'\u2019\- ]+$"), '');
  if (value.length < 2 || value.length > 80) return null;
  final tokens = value.split(' ').where((t) => t.isNotEmpty).toList();
  if (tokens.isEmpty) return null;
  if (tokens.every(
    (t) => _nameStopWords.contains(t.toLowerCase().replaceAll(RegExp(r"[.'\u2019-]"), '')),
  )) {
    return null;
  }
  if (!RegExp('[$_letter]').hasMatch(value)) return null;
  return value;
}

String? _normalizeAccountToken(String raw) {
  final value = raw.trim().replaceAll(RegExp(r'[\s-]'), '').replaceAll(RegExp('[xX]'), '*');
  if (!RegExp(r'^[0-9*]{4,64}$').hasMatch(value)) return null;
  final digits = value.replaceAll('*', '');
  if (digits.length < 4) return null;
  return value;
}

({String? name, String? phone, String? payerAccountMasked}) _extractSenderParty(String text) {
  final startPattern = RegExp(
    r'\b(?:received\s+from|credited\s+from|paid\s+by|payment\s+from|from)\s+',
    caseSensitive: false,
  );
  for (final start in startPattern.allMatches(text)) {
    final begin = start.end;
    final tail = text.substring(begin, begin + 200 > text.length ? text.length : begin + 200);
    final stop = RegExp(
      r'[.;\n]|,\s*(?:date|ref(?:erence)?|transaction|txn|trx|reason|phone|mobile)\b|\s+(?:mobile\s+number|phone\s+number|on\s+\d|at\s+\d|date\b|ref(?:erence)?\b|transaction\b|txn\b|trx\b|via\b|reason\b|your\s+(?:current\s+)?balance\b)',
      caseSensitive: false,
    ).firstMatch(tail);
    var segment = (stop == null ? tail : tail.substring(0, stop.start)).trim();
    segment = segment.replaceAll(RegExp(r'[,\s]+$'), '');
    if (segment.isEmpty) continue;

    final phone = _extractPhoneToken(segment);
    final parenthesized = RegExp(r'\(([^)]*)\)')
        .allMatches(segment)
        .map((m) => m.group(1)!.trim())
        .toList();
    String? parenName;
    for (final value in parenthesized) {
      if (_extractPhoneToken(value) == null && RegExp('[$_letter]').hasMatch(value)) {
        parenName = _cleanName(value);
        if (parenName != null) break;
      }
    }

    String? payerAccountMasked;
    final maskedMatch = RegExp(
      r'(?:^|\s)((?:251|0)?[79][0-9*]{8,14}|[0-9][0-9*Xx]{3,31})(?:\s|$)',
    ).firstMatch(segment);
    if (maskedMatch != null && maskedMatch.group(1)!.contains('*')) {
      payerAccountMasked = _normalizeAccountToken(maskedMatch.group(1)!);
    } else {
      final accountMatch = RegExp(
        r'account\s*(?:no\.?|number)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,31})',
        caseSensitive: false,
      ).firstMatch(segment);
      if (accountMatch != null) payerAccountMasked = _normalizeAccountToken(accountMatch.group(1)!);
    }

    final withoutPhones = segment
        .replaceAll(RegExp(r'\([^)]*\)'), ' ')
        .replaceAll(RegExp(r'(?<![\d+])(?:\+?251|0)?[79](?:[\s-]?\d){8}(?![\d])'), ' ')
        .replaceAll(
          RegExp(r'\b(?:phone|mobile|number|account|wallet|telebirr|etb|birr)\b', caseSensitive: false),
          ' ',
        )
        .replaceAll(RegExp(r'(?:^|\s)(?:251|0)?[79][0-9*]{8,14}(?:\s|$)'), ' ')
        .replaceAll(RegExp(r'[0-9*Xx]{4,}'), ' ');
    final outsideName = _cleanName(withoutPhones);
    final name = outsideName ?? parenName;
    if (name == null && phone == null && payerAccountMasked == null) continue;
    return (name: name, phone: phone, payerAccountMasked: payerAccountMasked);
  }
  return (name: null, phone: null, payerAccountMasked: null);
}

String _trimReceiverText(String raw) {
  final sentence = RegExp(r'\.\s').firstMatch(raw);
  return sentence == null ? raw : raw.substring(0, sentence.start);
}

({String? name, String? account}) _extractReceiver(String text) {
  final labelled = RegExp(
    r'\b(?:receiver(?:\s+name)?|beneficiary|merchant(?:\s+name)?|payee)\s*[:\-]\s*([^\n,;.]{2,80})',
    caseSensitive: false,
  ).firstMatch(text);
  if (labelled != null) {
    final name = _cleanName(_trimReceiverText(labelled.group(1)!));
    if (name != null && !RegExp(r'^(?:your|the|my|our|account|wallet)\b', caseSensitive: false).hasMatch(name)) {
      final accountMatch = RegExp(
        r'\breceiver\s+account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})',
        caseSensitive: false,
      ).firstMatch(text);
      return (name: name, account: accountMatch == null ? null : _normalizeAccountToken(accountMatch.group(1)!));
    }
  }

  final receiverAccountMatch = RegExp(
    r'\b(?:receiver|recipient|merchant)\s+account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})',
    caseSensitive: false,
  ).firstMatch(text);
  final receiverAccount =
      receiverAccountMatch == null ? null : _normalizeAccountToken(receiverAccountMatch.group(1)!);

  final toAccount = RegExp(
    r'\b(?:credited\s+to|deposited\s+(?:to|into)|to|into)\s+(?:your\s+|the\s+)?(?:telebirr\s+)?(?:wallet\s+)?account\s*(?:no\.?|number|#)?\s*[:#-]?\s*([0-9*Xx][0-9*Xx-]{3,63})',
    caseSensitive: false,
  ).firstMatch(text);
  if (toAccount != null) {
    return (name: null, account: _normalizeAccountToken(toAccount.group(1)!));
  }

  final namedAccount = RegExp(
    '\\b(?:credited\\s+to|deposited\\s+(?:to|into)|to|into)\\s+($_nameSequence)\\s+(?:\'s\\s+)?(?:telebirr\\s+)?(?:wallet\\s+)?account\\s*(?:no\\.?|number|#)?\\s*[:#-]?\\s*([0-9*Xx][0-9*Xx-]{3,63})',
    caseSensitive: false,
  ).firstMatch(text);
  if (namedAccount != null) {
    final name = _cleanName(_trimReceiverText(namedAccount.group(1)!));
    final account = _normalizeAccountToken(namedAccount.group(2)!);
    if (name != null &&
        !RegExp(r'^(?:your|the|my|our|account|wallet)\b', caseSensitive: false).hasMatch(name)) {
      return (name: name, account: account);
    }
    return (name: null, account: account);
  }

  final creditedTo = RegExp(
    '\\b(?:credited\\s+to|deposited\\s+(?:to|into))\\s+($_nameSequence)',
    caseSensitive: false,
  ).firstMatch(text);
  if (creditedTo != null) {
    final name = _cleanName(_trimReceiverText(creditedTo.group(1)!));
    if (name != null &&
        !RegExp(r'^(?:your|the|my|our|account|wallet)\b', caseSensitive: false).hasMatch(name)) {
      return (name: name, account: receiverAccount);
    }
  }

  final dear = RegExp('\\bDear\\s+($_nameSequence)', caseSensitive: false).firstMatch(text);
  if (dear != null) {
    var candidate = dear.group(1)!;
    final stop = RegExp(
      r'\s+(?:you\s+(?:have|received|got|sent|transferred)|has\s+been|have\s+been|from\b|to\b|for\b|on\b|at\b|with\b|via\b|account\b|wallet\b|amount\b|transaction\b|ref(?:erence)?\b).*',
      caseSensitive: false,
    ).firstMatch(candidate);
    if (stop != null) candidate = candidate.substring(0, stop.start);
    final name = _cleanName(candidate);
    if (name != null) return (name: name, account: receiverAccount);
  }
  return (name: null, account: receiverAccount);
}

int _monthNumber(String name) => const {
      'JAN': 1,
      'FEB': 2,
      'MAR': 3,
      'APR': 4,
      'MAY': 5,
      'JUN': 6,
      'JUL': 7,
      'AUG': 8,
      'SEP': 9,
      'OCT': 10,
      'NOV': 11,
      'DEC': 12,
    }[name.toUpperCase()] ??
    0;

int _normalizeYear(String raw) {
  final value = int.tryParse(raw);
  if (value == null) return 0;
  if (raw.length <= 2) return value >= 70 ? 1900 + value : 2000 + value;
  return value;
}

String? _formatDateOnly(int year, int month, int day) {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  final check = DateTime.utc(year, month, day);
  if (check.year != year || check.month != month || check.day != day) return null;
  return '${year.toString().padLeft(4, '0')}-${month.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}';
}

DateTime? _addisToInstant(
  int year,
  int month,
  int day,
  String? hourRaw,
  String? minuteRaw,
  String? secondRaw,
  String? ampm,
) {
  if (_formatDateOnly(year, month, day) == null || hourRaw == null || minuteRaw == null) return null;
  var hour = int.tryParse(hourRaw);
  final minute = int.tryParse(minuteRaw);
  final second = secondRaw == null ? 0 : int.tryParse(secondRaw);
  if (hour == null || minute == null || second == null) return null;
  if (ampm != null) {
    final marker = ampm.toUpperCase();
    if (marker == 'PM' && hour < 12) hour += 12;
    if (marker == 'AM' && hour == 12) hour = 0;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  return DateTime.utc(year, month, day, hour, minute, second).subtract(const Duration(hours: 3));
}

({DateTime? instant, String? dateOnly, bool invalid}) extractTelebirrDateInfo(String body) {
  final text = _normalizeText(body);
  final iso = RegExp(
    r'\b(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b',
    caseSensitive: false,
  ).firstMatch(text);
  if (iso != null) {
    final year = int.parse(iso.group(1)!);
    final month = int.parse(iso.group(2)!);
    final day = int.parse(iso.group(3)!);
    final dateOnly = _formatDateOnly(year, month, day);
    if (dateOnly == null) return (instant: null, dateOnly: null, invalid: true);
    if (iso.group(4) == null) return (instant: null, dateOnly: dateOnly, invalid: false);
    final instant = _addisToInstant(year, month, day, iso.group(4), iso.group(5), iso.group(6), iso.group(7));
    return instant == null
        ? (instant: null, dateOnly: null, invalid: true)
        : (instant: instant, dateOnly: null, invalid: false);
  }

  final numeric = RegExp(
    r'\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?\b',
    caseSensitive: false,
  ).firstMatch(text);
  if (numeric != null) {
    final day = int.parse(numeric.group(1)!);
    final month = int.parse(numeric.group(2)!);
    final year = _normalizeYear(numeric.group(3)!);
    final dateOnly = _formatDateOnly(year, month, day);
    if (dateOnly == null) return (instant: null, dateOnly: null, invalid: true);
    if (numeric.group(4) == null) return (instant: null, dateOnly: dateOnly, invalid: false);
    final instant = _addisToInstant(year, month, day, numeric.group(4), numeric.group(5), numeric.group(6), numeric.group(7));
    return instant == null
        ? (instant: null, dateOnly: null, invalid: true)
        : (instant: instant, dateOnly: null, invalid: false);
  }

  const months = 'JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC';
  final mdy = RegExp(
    '\\b($months)[A-Za-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{2,4})(?:[,\\s]+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(AM|PM))?)?\\b',
    caseSensitive: false,
  ).firstMatch(text);
  if (mdy != null) {
    final month = _monthNumber(mdy.group(1)!);
    final day = int.parse(mdy.group(2)!);
    final year = _normalizeYear(mdy.group(3)!);
    final dateOnly = _formatDateOnly(year, month, day);
    if (dateOnly == null) return (instant: null, dateOnly: null, invalid: true);
    if (mdy.group(4) == null) return (instant: null, dateOnly: dateOnly, invalid: false);
    final instant = _addisToInstant(year, month, day, mdy.group(4), mdy.group(5), mdy.group(6), mdy.group(7));
    return instant == null
        ? (instant: null, dateOnly: null, invalid: true)
        : (instant: instant, dateOnly: null, invalid: false);
  }

  final dmy = RegExp(
    '\\b(\\d{1,2})\\s+($months)[A-Za-z]*\\s+(\\d{2,4})(?:[,\\s]+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\s*(AM|PM))?)?\\b',
    caseSensitive: false,
  ).firstMatch(text);
  if (dmy != null) {
    final day = int.parse(dmy.group(1)!);
    final month = _monthNumber(dmy.group(2)!);
    final year = _normalizeYear(dmy.group(3)!);
    final dateOnly = _formatDateOnly(year, month, day);
    if (dateOnly == null) return (instant: null, dateOnly: null, invalid: true);
    if (dmy.group(4) == null) return (instant: null, dateOnly: dateOnly, invalid: false);
    final instant = _addisToInstant(year, month, day, dmy.group(4), dmy.group(5), dmy.group(6), dmy.group(7));
    return instant == null
        ? (instant: null, dateOnly: null, invalid: true)
        : (instant: instant, dateOnly: null, invalid: false);
  }
  return (instant: null, dateOnly: null, invalid: false);
}

String? _extractReceiptUrl(String text) {
  final pattern = RegExp("https://[^\\s<>\"')\\]]+", caseSensitive: false);
  for (final match in pattern.allMatches(text)) {
    final value = match.group(0)!.replaceAll(RegExp(r'[.,;:!?]+$'), '');
    if (value.length <= 2048) return value;
  }
  return null;
}

bool _isOtpOnly(String text, ({String amountEtb, String currency})? amountInfo) {
  if (!_otpPattern.hasMatch(text)) return false;
  final hasCreditCue = _incomingPatterns.any((pattern) => pattern.hasMatch(text));
  final disclaimer = _otpDisclaimerPattern.hasMatch(text);
  return !(disclaimer && hasCreditCue && amountInfo != null);
}

PaymentSmsClassification classifyTelebirrSms(String body) {
  final text = _normalizeText(body);
  if (text.isEmpty) return PaymentSmsClassification.unknown;
  final amountInfo = extractTelebirrAmount(text);
  if (_isOtpOnly(text, amountInfo)) return PaymentSmsClassification.otpOnly;
  if (_failurePatterns.any((pattern) => pattern.hasMatch(text))) {
    return PaymentSmsClassification.paymentFailed;
  }
  if (_reversalPatterns.any((pattern) => pattern.hasMatch(text))) {
    return PaymentSmsClassification.paymentReversal;
  }
  final outgoing = _outgoingPatterns.any((pattern) => pattern.hasMatch(text));
  final incoming = _incomingPatterns.any((pattern) => pattern.hasMatch(text));
  if (outgoing && incoming) return PaymentSmsClassification.unknown;
  if (outgoing) return PaymentSmsClassification.outgoingPayment;
  if (incoming) return PaymentSmsClassification.incomingPayment;
  return PaymentSmsClassification.unknown;
}

({String id, double baseConfidence}) _chooseTemplate(
  PaymentSmsClassification classification, {
  required String text,
  required bool hasAmount,
}) {
  switch (classification) {
    case PaymentSmsClassification.outgoingPayment:
      return (id: 'telebirr-outgoing-transfer-v1', baseConfidence: 0.5);
    case PaymentSmsClassification.paymentReversal:
      return (id: 'telebirr-payment-reversal-v1', baseConfidence: 0.55);
    case PaymentSmsClassification.paymentFailed:
      return (id: 'telebirr-payment-failed-v1', baseConfidence: 0.55);
    case PaymentSmsClassification.otpOnly:
      return (id: 'telebirr-otp-only-v1', baseConfidence: 0);
    case PaymentSmsClassification.unknown:
      return (id: 'telebirr-unknown-v1', baseConfidence: 0);
    case PaymentSmsClassification.incomingPayment:
      if (hasAmount &&
          RegExp(r'\bDear\s+.+?\bYou\s+have\s+received\b', caseSensitive: false).hasMatch(text) &&
          RegExp(r'\bpayment\s+from\b', caseSensitive: false).hasMatch(text) &&
          RegExp(r'\btransaction\s+number\b', caseSensitive: false).hasMatch(text)) {
        return (id: 'telebirr-merchant-received-v1', baseConfidence: 0.62);
      }
      if (hasAmount && RegExp(r'\byou\s+have\s+received\b', caseSensitive: false).hasMatch(text)) {
        return (id: 'telebirr-received-from-v1', baseConfidence: 0.52);
      }
      return (id: 'telebirr-generic-incoming-v1', baseConfidence: 0.44);
  }
}

TelebirrParsedMessage parseTelebirrSms({
  required String sender,
  required String body,
}) {
  final text = _normalizeText(body);
  final senderTrusted = isTrustedTelebirrSender(sender);
  final rawSmsHash = buildPaymentSmsFingerprint(senderId: sender, body: body);
  if (!senderTrusted) {
    return TelebirrParsedMessage(
      classification: PaymentSmsClassification.unknown,
      originalSms: body,
      parserTemplate: 'telebirr-unknown-v1',
      parserConfidence: 0,
      reason: 'UNTRUSTED_SENDER',
      senderTrusted: false,
      rawSmsHash: rawSmsHash,
    );
  }

  final amountInfo = extractTelebirrAmount(text);
  var classification = classifyTelebirrSms(text);
  String? reason;
  if (classification == PaymentSmsClassification.otpOnly) {
    reason = 'NOT_A_PAYMENT';
  } else if (classification == PaymentSmsClassification.unknown &&
      RegExp(r'\b(?:received|credited)\b', caseSensitive: false).hasMatch(text)) {
    reason = amountInfo == null ? 'NO_AMOUNT' : 'AMBIGUOUS_PAYMENT_CUE';
  } else if (classification == PaymentSmsClassification.unknown) {
    reason = amountInfo == null &&
            RegExp(r'\b(?:payment|transaction|received|credited)\b', caseSensitive: false)
                .hasMatch(text)
        ? 'NO_AMOUNT'
        : 'UNKNOWN_TEMPLATE';
  }
  if (classification == PaymentSmsClassification.incomingPayment && amountInfo == null) {
    classification = PaymentSmsClassification.unknown;
    reason = 'NO_AMOUNT';
  }

  final transactionRef = extractTelebirrReference(text);
  final dateInfo = extractTelebirrDateInfo(text);
  final senderParty = _extractSenderParty(text);
  final receiver = _extractReceiver(text);
  final receiptUrl = _extractReceiptUrl(body);
  final customerPhone = senderParty.phone ?? _extractPhoneToken(text);

  if (classification == PaymentSmsClassification.incomingPayment && dateInfo.invalid && reason == null) {
    reason = 'INVALID_DATE';
  }
  if (classification == PaymentSmsClassification.incomingPayment &&
      !dateInfo.invalid &&
      dateInfo.instant == null &&
      dateInfo.dateOnly == null &&
      reason == null) {
    reason = 'MISSING_DATE';
  }
  if (classification == PaymentSmsClassification.incomingPayment && transactionRef == null && reason == null) {
    reason = 'MISSING_TRANSACTION_REFERENCE';
  }

  final hasAmount = amountInfo != null;
  final template = _chooseTemplate(classification, text: text, hasAmount: hasAmount);
  var confidence = template.baseConfidence;
  if (classification == PaymentSmsClassification.incomingPayment) {
    if (hasAmount) confidence += 0.14;
    if (transactionRef != null) confidence += 0.10;
    if (dateInfo.instant != null || dateInfo.dateOnly != null) confidence += 0.08;
    if (senderParty.name != null || senderParty.phone != null || senderParty.payerAccountMasked != null) {
      confidence += 0.08;
    }
    if (receiver.name != null || receiver.account != null) confidence += 0.05;
    confidence += 0.04;
  }
  if (dateInfo.invalid) confidence -= 0.05;
  if (dateInfo.instant == null && dateInfo.dateOnly == null && !dateInfo.invalid) {
    confidence -= 0.25;
  }
  if (transactionRef == null) confidence -= 0.04;
  final clamped = confidence.clamp(0.0, 0.99).toDouble();
  final roundedConfidence = (clamped * 100).round() / 100;

  return TelebirrParsedMessage(
    classification: classification,
    transactionRef: transactionRef,
    amountEtb: amountInfo?.amountEtb,
    currency: amountInfo?.currency,
    customerName: senderParty.name,
    customerPhone: customerPhone,
    payerAccountMasked: senderParty.payerAccountMasked,
    receiverName: receiver.name,
    receiverAccount: receiver.account,
    transactionAt: dateInfo.instant,
    transactionDate: dateInfo.dateOnly,
    transactionTimeUnknown: dateInfo.dateOnly != null,
    receiptUrl: receiptUrl,
    originalSms: body,
    parserTemplate: template.id,
    parserConfidence: roundedConfidence.toDouble(),
    reason: reason,
    senderTrusted: senderTrusted,
    rawSmsHash: rawSmsHash,
  );
}
