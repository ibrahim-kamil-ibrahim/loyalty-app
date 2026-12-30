import '../../../core/utils/phone.dart';
import 'payment_models.dart';

/// Extensible provider-adapter architecture for Smart Payment Rewards.
///
/// Each provider has its own parser and version. Unknown senders or formats
/// are returned as UNRECOGNIZED / ignored — never guessed. SMS parsing is only
/// a detection signal: the backend independently verifies every payment.

abstract class PaymentSmsParser {
  PaymentProviderInfo get info;
  PaymentParseResult parse(PaymentSms sms);
}

/// Shared conservative parser used by provider-specific subclasses.
///
/// It never invents a transaction reference, always rejects OTP/password
/// messages, requires an explicit credit cue for incoming payments and rejects
/// debit / failed / reversed notifications.
abstract class BasePaymentParser implements PaymentSmsParser {
  const BasePaymentParser();

  @override
  PaymentProviderInfo get info;

  String get parserVersion => info.parserVersion;

  static final _otpPattern = RegExp(
    r'\b(otp|one[\s-]?time|verification\s*code|verify\s*code|password|passcode|pin)\b',
    caseSensitive: false,
  );
  static final _failurePattern = RegExp(
    r'\b(failed|unsuccessful|declined|rejected|cancell?ed|reversed|reversal|refund(?:ed)?|returned|not\s+(?:successful|completed)|insufficient)\b',
    caseSensitive: false,
  );
  static final _debitPattern = RegExp(
    r'\b(debited|withdrawn|withdrawal|you\s+have\s+paid|you\s+paid|paid\s+to|sent\s+to|transferred\s+to|you\s+have\s+sent|you\s+sent|purchase(?:d)?|charged|airtime|bill\s+payment|payment\s+of|you\s+have\s+(?:successfully\s+)?transferred|successfully\s+transferred|transferred\s+(?:etb|birr)?\s*[0-9.,]*\s*from\s+(?:your\s+|the\s+)?account)\b',
    caseSensitive: false,
  );
  static final _creditPattern = RegExp(
    r'\b(credited|credit\s+alert|account\s+credit|you\s+have\s+received|you\s+received|received|deposited|deposit|transferred\s+to\s+you|sent\s+you|incoming|inward|cash[\s-]?in|added\s+to\s+(?:your\s+|the\s+)?account|has\s+been\s+credited)\b',
    caseSensitive: false,
  );

  bool matchesIncomingFormat(String body) => _creditPattern.hasMatch(body);

  @override
  PaymentParseResult parse(PaymentSms sms) {
    final body = sms.body.trim();
    if (body.isEmpty) {
      return const PaymentParseResult.unrecognized(reason: 'EMPTY_MESSAGE');
    }
    final amount = extractAmount(body);
    final hasOtpWord = _otpPattern.hasMatch(body);
    final hasCreditCue = _creditPattern.hasMatch(body);
    // Genuine bank alerts often end with "Do not share your OTP/PIN". Allow
    // that disclaimer only when the message also clearly describes an incoming
    // credit with an amount; all other OTP/password/PIN messages stay ignored.
    final otpDisclaimer = RegExp(
      r"(?:do\s+not|don'?t|never)\s+share.{0,40}\b(?:otp|pin|password|passcode)\b",
      caseSensitive: false,
    ).hasMatch(body);
    if (hasOtpWord && !(otpDisclaimer && hasCreditCue && amount != null)) {
      return PaymentParseResult.ignored('NOT_A_PAYMENT', providerId: info.id);
    }
    if (amount == null) {
      return PaymentParseResult.unrecognized(
        reason: 'NO_AMOUNT',
        providerId: info.id,
      );
    }

    final failed = _failurePattern.hasMatch(body);
    final isDebit = _debitPattern.hasMatch(body);
    final isCredit = _creditPattern.hasMatch(body);

    if (failed) {
      final direction = isCredit && !isDebit ? PaymentDirection.credit : PaymentDirection.debit;
      return PaymentParseResult.ignored(
        direction == PaymentDirection.credit ? 'PAYMENT_FAILED' : 'PAYMENT_REVERSED',
        providerId: info.id,
      );
    }
    // A message that says "paid to" / "sent to" is outgoing, even if it also
    // contains words like "received" (e.g. "payment received by merchant").
    if (isDebit && !RegExp(r'\b(from|by|you\s+have\s+received|credited)\b', caseSensitive: false)
        .hasMatch(body.split(' ').take(3).join(' '))) {
      // Conservative: explicit outgoing cues always win unless the credit cue
      // is clearly the main verb.
      if (!isCredit || isDebit) {
        return PaymentParseResult.ignored('OUTGOING_PAYMENT', providerId: info.id);
      }
    }
    if (isDebit && !isCredit) {
      return PaymentParseResult.ignored('OUTGOING_PAYMENT', providerId: info.id);
    }
    if (!isCredit) {
      return PaymentParseResult.unrecognized(
        reason: 'NO_CREDIT_INDICATOR',
        providerId: info.id,
      );
    }

    final ref = extractReference(body);
    final phone = extractPhone(body);
    final name = extractName(body);
    final payerAccountMasked = extractPayerAccountMasked(body);
    final receiverName = extractReceiverName(body);
    final receiverAccount = extractReceiverAccount(body);
    final senderName = extractBySenderName(body);
    final receiptUrl = extractReceiptUrl(body);
    final dateInfo = extractDateInfo(body);
    final transactionAt = dateInfo.instant;

    return PaymentParseResult.parsed(
      ParsedPayment(
        providerId: info.id,
        providerName: info.name,
        senderId: sms.sender.trim(),
        amountEtb: amount,
        direction: PaymentDirection.credit,
        successful: true,
        receivedAt: sms.receivedAt,
        transactionAt: transactionAt,
        transactionDate: dateInfo.dateOnly,
        transactionTimeUnknown: dateInfo.dateOnly != null,
        transactionRef: ref,
        customerPhone: phone,
        customerName: name,
        payerAccountMasked: payerAccountMasked,
        receiverName: receiverName,
        receiverAccount: receiverAccount,
        senderName: senderName,
        receiptUrl: receiptUrl,
        parserVersion: parserVersion,
        referenceMissing: ref == null,
      ),
    );
  }

  /// Extracts an exact ETB decimal string (never a double).
  static String? extractAmount(String body) {
    final patterns = <RegExp>[
      RegExp(r'(?:ETB|Birr|ብር)\s*[:#]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)', caseSensitive: false),
      RegExp(r'([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr|ብር)', caseSensitive: false),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(body);
      if (match == null) continue;
      final normalized = _normalizeAmount(match.group(1)!);
      if (normalized != null) return normalized;
    }
    return null;
  }

  static String? _normalizeAmount(String raw) {
    var value = raw.trim();
    // 1,234.56 → 1234.56 ; 500,50 → 500.50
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
    final valid = RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(value);
    if (!valid) return null;
    final whole = value.split('.').first.replaceFirst(RegExp(r'^0+'), '');
    if ((whole.isEmpty ? '0' : whole) == '0') return null; // zero amount
    return value;
  }

  static String? extractReference(String body) {
    final patterns = <RegExp>[
      RegExp(
        r'(?:transaction|txn|trx|trans(?:action)?)\.?\s*(?:id|no\.?|number|ref(?:erence)?)?\s*(?:no\.?|number|id|code)?\s*(?:is|[:#\-=])?\s*([A-Za-z0-9][A-Za-z0-9_\-]{3,39})',
        caseSensitive: false,
      ),
      RegExp(
        r'\b(?:ref(?:erence)?|rrn)\.?\s*(?:code|no\.?|number|id)?\s*(?:is|[:#\-=])?\s*([A-Za-z0-9][A-Za-z0-9_\-]{3,39})',
        caseSensitive: false,
      ),
      // CBE transaction references start with FT followed by a date/sequence
      // (e.g. FT261229ABCD). Extract them even when the SMS label is shortened
      // or localized and the generic "Ref No:" pattern does not match.
      RegExp(
        r'\b(FT[0-9][A-Z0-9]{5,30})\b',
        caseSensitive: false,
      ),
      // Receipt URLs/numbers (e.g. ZamZam Bank receipt page).
      RegExp(
        r'[/\\]receipt[/\\]([A-Za-z0-9][A-Za-z0-9_\-]{3,39})',
        caseSensitive: false,
      ),
      RegExp(
        r'\breceipt\s*(?:no\.?|number|id|#)?\s*(?:is|[:#\-=])?\s*([A-Za-z0-9][A-Za-z0-9_\-]{3,39})',
        caseSensitive: false,
      ),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(body);
      if (match == null) continue;
      final ref = match.group(1)!.toUpperCase();
      // Require a digit so words like "SUCCESS" are not mistaken for refs.
      if (!RegExp(r'\d').hasMatch(ref)) continue;

      // Avoid capturing common trailing words.
      if (const {'SUCCESS', 'FAILED', 'COMPLETED', 'PAYMENT'}.contains(ref)) continue;
      return ref;
    }
    return null;
  }

  static String? extractPhone(String body) {
    final pattern = RegExp(r'(?<![\d])(?:\+?251|0)?\s?[79](?:[\s-]?\d){8}(?![\d])');
    for (final match in pattern.allMatches(body)) {
      final digits = match.group(0)!.replaceAll(RegExp(r'[^\d+]'), '');
      if (digits.length < 9) continue;
      final normalized = normalizePhone(digits);
      if (RegExp(r'^\+251[79]\d{8}$').hasMatch(normalized)) return normalized;
    }
    return null;
  }

  static const _nameStopWords = <String>{
    'account',
    'accounts',
    'your account',
    'the account',
    'my account',
    'bank',
    'wallet',
    'mobile',
    'number',
    'customer',
    'client',
    'merchant',
    'business',
    'unknown',
    'sender',
    'receiver',
  };

  static String? extractName(String body) {
    final fromPattern = RegExp(
      r"\bfrom\s+([A-Za-z][A-Za-z.'-]+(?:\s+[A-Za-z][A-Za-z.'-]+){0,4})",
      caseSensitive: false,
    );
    final match = fromPattern.firstMatch(body);
    if (match != null) {
      var name = match.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim();
      // Trim trailing cue words accidentally captured, including a sentence
      // period followed by a label such as "Trans. Ref. No:".
      name = name.replaceFirst(
        RegExp(
          r'(?:\.\s*|\s+)(?:an\s+amount\b.*$|amount\s+of\b.*$|on\b.*$|at\b.*$|for\b.*$|with\b.*$|via\b.*$|using\b.*$|account\b.*$|ref(?:erence)?\b.*$|trans(?:action)?\b.*$|txn?\b.*$|trx\b.*$|id\b.*$|mobile\b.*$|number\b.*$).*$',
          caseSensitive: false,
        ),
        '',
      );
      name = name.replaceAll(RegExp(r'[\(\[].*$'), '').trim();
      name = name.replaceAll(RegExp(r'[.,;:!?]+$'), '').trim();
      if (name.length >= 2 &&
          !RegExp(r'^\d').hasMatch(name) &&
          !_nameStopWords.contains(name.toLowerCase())) {
        return name;
      }
    }
    final parenPattern = RegExp(r"\(([A-Za-z][A-Za-z.'-]+(?:\s+[A-Za-z.'-]+){0,3})\)");
    final paren = parenPattern.firstMatch(body);
    if (paren != null) {
      final name = paren.group(1)!.trim();
      if (!_nameStopWords.contains(name.toLowerCase())) return name;
    }
    return null;
  }

  /// Extracts masked payer account digits such as `1*******9123` when the SMS
  /// includes them. Never accepts an unmasked full account number.
  static String? extractPayerAccountMasked(String body) {
    String? normalize(String raw) {
      final value = raw.trim().replaceAll(RegExp(r'[\s-]'), '').replaceAll(RegExp('[xX]'), '*');
      if (!RegExp(r'^[0-9*]{4,32}$').hasMatch(value)) return null;
      if (!value.contains('*')) return null;
      final digits = value.replaceAll('*', '');
      if (digits.length < 4) return null;
      return value;
    }

    final tokenPattern = RegExp(r'\b[0-9][0-9*Xx]{3,31}\b');
    for (final pattern in <RegExp>[
      RegExp(
        r'\bfrom\s+(?:your\s+)?account\s*(?:no\.?|number)?\s*[:#\-]?\s*([0-9][0-9*Xx]{3,31})',
        caseSensitive: false,
      ),
      RegExp(
        r'\b(?:payer|sender)\s+account\s*(?:no\.?|number)?\s*[:#\-]?\s*([0-9][0-9*Xx]{3,31})',
        caseSensitive: false,
      ),
    ]) {
      final match = pattern.firstMatch(body);
      final normalized = match == null ? null : normalize(match.group(1)!);
      if (normalized != null) return normalized;
    }

    // Look for masked account digits after "from" (payer side), avoiding the
    // recipient's "your account ..." near the start of CBE credit alerts.
    final fromMatch = RegExp(r'\bfrom\b', caseSensitive: false).firstMatch(body);
    if (fromMatch != null) {
      var segment = body.substring(fromMatch.end);
      final end = segment.indexOf(RegExp(r'[.\n]'));
      if (end >= 0) segment = segment.substring(0, end);
      if (segment.length > 100) segment = segment.substring(0, 100);
      for (final match in tokenPattern.allMatches(segment)) {
        final normalized = normalize(match.group(0)!);
        if (normalized != null) return normalized;
      }
    }

    // If the message contains exactly one masked token, it is unambiguous.
    final tokens = <String>{};
    String? firstRaw;
    for (final match in tokenPattern.allMatches(body)) {
      final normalized = normalize(match.group(0)!);
      if (normalized == null) continue;
      tokens.add(normalized);
      firstRaw ??= match.group(0);
    }
    if (tokens.length != 1 || firstRaw == null) return null;
    // Do not mistake a receiver/owned account ("your account ... is credited")
    // for the payer-side account when no explicit "from"/payer label exists.
    final idx = body.indexOf(firstRaw);
    final prefix = idx < 0
        ? ''
        : body.substring(idx > 40 ? idx - 40 : 0, idx).trimRight();
    if (RegExp(
      r'''(?:your|receiver|recipient|beneficiary|merchant)\s+(?:wallet\s+)?account\s*(?:no\.?|number|#)?\s*[:#\-]?\s*["']?$''',
      caseSensitive: false,
    ).hasMatch(prefix)) {
      return null;
    }
    return tokens.single;
  }

  /// Extracts a receiver/beneficiary/merchant name when explicitly labelled.
  /// The value is untrusted and is verified server-side against registered
  /// receiving-account names; missing/ambiguous text is left null.
  static String? extractReceiverName(String body) {
    const stop = <String>{
      'account',
      'accounts',
      'your account',
      'the account',
      'my account',
      'you',
      'your',
      'the',
      'bank',
      'wallet',
      'mobile',
      'number',
      'customer',
      'client',
      'merchant',
      'business',
      'unknown',
      'sender',
      'receiver',
      'recipient',
      'beneficiary',
      'to',
      'cashier',
      'sir',
      'madam',
      'member',
      'user',
      'valued',
    };
    final labelledPatterns = <RegExp>[
      RegExp(
        r'\b(?:credited\s+to|deposited\s+(?:in|into|to)|receiver|recipient|beneficiary|merchant)\s*[:\-]?\s+([A-Za-z][A-Za-z.\x27-]+(?:\s+[A-Za-z][A-Za-z.\x27-]+){0,4})',
        caseSensitive: false,
      ),
      RegExp(
        r'\bto\s+([A-Za-z][A-Za-z.\x27-]+(?:\s+[A-Za-z][A-Za-z.\x27-]+){0,4})\s+(?:account|wallet)\b',
        caseSensitive: false,
      ),
    ];
    // "Dear <business name>" is a common receiver greeting; generic greetings
    // such as "Dear Customer" or "Dear Cashier" are never receiver names.
    final dearPattern = RegExp(
      r'\bDear[ \t]+([A-Za-z][A-Za-z.\x27-]*(?:[ \t]+[A-Za-z][A-Za-z.\x27-]*){0,4})',
      caseSensitive: false,
    );
    final patterns = <RegExp>[...labelledPatterns, dearPattern];
    for (var i = 0; i < patterns.length; i++) {
      final match = patterns[i].firstMatch(body);
      if (match == null) continue;
      var name = match.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim();
      name = name.split(RegExp(r'[.,;:!?]')).first.trim();
      if (i < labelledPatterns.length) {
        name = name.split(RegExp(r'\.\s+')).first;
        name = name.replaceFirst(
          RegExp(
            r'(?:\.\s*|\s+)(?:account\b.*$|amount\b.*$|with\b.*$|via\b.*$|receiver\b.*$|recipient\b.*$|beneficiary\b.*$|merchant\b.*$|ref(?:erence)?\b.*$|transaction\b.*$|txn\b.*$|trx\b.*$|on\b.*$|at\b.*$|for\b.*$).*$',
            caseSensitive: false,
          ),
          '',
        );
        name = name.replaceAll(RegExp(r'[.,;:!?]+$'), '').trim();
      }
      if (name.length < 2) continue;
      final lower = name.toLowerCase();
      if (stop.contains(lower)) continue;
      if (RegExp(r'^\d').hasMatch(name)) continue;
      // Generic phrases like "credited to your wallet account" are not names.
      if (RegExp(r'^(?:your|you|the|my|our|account|wallet)\b').hasMatch(lower)) continue;
      if (lower.split(' ').every(stop.contains)) continue;
      return name;
    }
    return null;
  }

  /// Extract an explicit `by <name>` sender hint (e.g. ZamZam). This is only a
  /// hint for the backend's "business name is not a customer" guard.
  static String? extractBySenderName(String body) {
    final pattern = RegExp(
      r'\bby[ \t]+([A-Za-z][A-Za-z.\x27-]*(?:[ \t]+[A-Za-z][A-Za-z.\x27-]*){0,4})',
      caseSensitive: false,
    );
    final match = pattern.firstMatch(body);
    if (match == null) return null;
    var name = match.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim();
    name = name.split(RegExp(r'[.,;:!?]')).first.trim();
    if (name.length < 2) return null;
    final lower = name.toLowerCase();
    const stop = <String>{
      'ref',
      'reference',
      'link',
      'bank',
      'account',
      'wallet',
      'you',
      'your',
      'the',
      'cashier',
      'customer',
    };
    if (stop.contains(lower)) return null;
    if (RegExp(r'^\d').hasMatch(name)) return null;
    if (lower.split(' ').every(stop.contains)) return null;
    return name;
  }

  /// Extracts a labelled receiver account (masked or full). Payer-side accounts
  /// are never used. The backend decides whether the account is strong enough
  /// to verify a receiving account.
  static String? extractReceiverAccount(String body) {
    String? normalize(String raw) {
      final value = raw.trim().replaceAll(RegExp(r'[\s-]'), '').replaceAll(RegExp('[xX]'), '*');
      if (!RegExp(r'^[0-9*]{4,32}$').hasMatch(value)) return null;
      final digits = value.replaceAll('*', '');
      if (digits.length < 4) return null;
      return value;
    }

    final patterns = <RegExp>[
      RegExp(
        r'''\b(?:receiver|recipient|beneficiary|merchant)\s+account\s*(?:no\.?|number|#)?\s*[:#\-]?\s*["']?([0-9*][0-9*Xx]{3,31})["']?''',
        caseSensitive: false,
      ),
      RegExp(
        r'''\b(?:credited\s+to|deposited\s+(?:to|into)|transferred\s+to)\s+account\s*(?:no\.?|number|#)?\s*[:#\-]?\s*["']?([0-9*][0-9*Xx]{3,31})["']?''',
        caseSensitive: false,
      ),
      RegExp(
        r'''\baccount\s*(?:no\.?|number|#)?\s*[:#\-]?\s*["']?([0-9*][0-9*Xx]{3,31})["']?\s+(?:(?:has\s+been|is)\s+)?(?:credited|received|deposited)\b''',
        caseSensitive: false,
      ),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(body);
      final normalized = match == null ? null : normalize(match.group(1)!);
      if (normalized != null) return normalized;
    }
    return null;
  }

  /// Extracts an official-receipt URL as an opaque string for the backend.
  /// The app itself never opens, follows, or fetches this link.
  static String? extractReceiptUrl(String body) {
    final pattern = RegExp(r'https://[^\s<>"\x27)\]}]+', caseSensitive: false);
    for (final match in pattern.allMatches(body)) {
      var value = match.group(0)!;
      value = value.replaceFirst(RegExp(r'[.,;:!?]+$'), '');
      if (value.length <= 2048 && value.toLowerCase().startsWith('https://')) {
        return value;
      }
    }
    return null;
  }

  /// Extracts a full timestamp when a clock time exists, otherwise an Addis
  /// calendar date (`YYYY-MM-DD`) with `instant = null` — never a fabricated
  /// 00:00 time.
  static ({DateTime? instant, String? dateOnly}) extractDateInfo(String body) {
    final iso = RegExp(
      r'(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?',
    ).firstMatch(body);
    if (iso != null) {
      return (
        instant: _addisToUtc(
          iso.group(1),
          iso.group(2),
          iso.group(3),
          iso.group(4),
          iso.group(5),
          iso.group(6),
          null,
        ),
        dateOnly: null,
      );
    }

    final slash = RegExp(
      r'(\d{1,2})/(\d{1,2})/(\d{4})(?:\s*(?:at)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?',
      caseSensitive: false,
    ).firstMatch(body);
    if (slash != null) {
      final dateOnly = _formatDateOnly(slash.group(3), slash.group(2), slash.group(1));
      if (slash.group(4) == null) {
        return (instant: null, dateOnly: dateOnly);
      }
      return (
        instant: _addisToUtc(
          slash.group(3),
          slash.group(2),
          slash.group(1),
          slash.group(4),
          slash.group(5),
          slash.group(6),
          slash.group(7),
        ),
        dateOnly: null,
      );
    }

    final dmy = RegExp(
      r'(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Za-z]*\s+(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?',
      caseSensitive: false,
    ).firstMatch(body);
    if (dmy != null) {
      final month = _monthNumber(dmy.group(2)!).toString().padLeft(2, '0');
      final dateOnly = _formatDateOnly(dmy.group(3), month, dmy.group(1));
      if (dmy.group(4) == null) {
        return (instant: null, dateOnly: dateOnly);
      }
      return (
        instant: _addisToUtc(
          dmy.group(3),
          month,
          dmy.group(1),
          dmy.group(4),
          dmy.group(5),
          dmy.group(6),
          null,
        ),
        dateOnly: null,
      );
    }
    return (instant: null, dateOnly: null);
  }

  static DateTime? extractDate(String body) => extractDateInfo(body).instant;

  static String? _formatDateOnly(String? yearRaw, String? monthRaw, String? dayRaw) {
    final year = int.tryParse(yearRaw ?? '');
    final month = int.tryParse(monthRaw ?? '');
    final day = int.tryParse(dayRaw ?? '');
    if (year == null || month == null || day == null) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    final check = DateTime.utc(year, month, day);
    if (check.year != year || check.month != month || check.day != day) return null;
    return '${year.toString().padLeft(4, '0')}-${month.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}';
  }

  static int _monthNumber(String month) {
    const months = {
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
    };
    return months[month.toUpperCase()] ?? 1;
  }

  /// Ethiopian SMS timestamps are Addis Ababa local time (UTC+3, no DST).
  static DateTime? _addisToUtc(
    String? yearRaw,
    String? monthRaw,
    String? dayRaw,
    String? hourRaw,
    String? minuteRaw,
    String? secondRaw,
    String? ampm,
  ) {
    final year = int.tryParse(yearRaw ?? '');
    final month = int.tryParse(monthRaw ?? '');
    final day = int.tryParse(dayRaw ?? '');
    if (year == null || month == null || day == null) return null;
    var hour = int.tryParse(hourRaw ?? '') ?? 0;
    final minute = int.tryParse(minuteRaw ?? '') ?? 0;
    final second = int.tryParse(secondRaw ?? '') ?? 0;
    if (ampm != null) {
      final marker = ampm.toUpperCase();
      if (marker == 'PM' && hour < 12) hour += 12;
      if (marker == 'AM' && hour == 12) hour = 0;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    final local = DateTime.utc(year, month, day, hour, minute, second);
    if (local.year != year || local.month != month || local.day != day) return null;
    return local.subtract(const Duration(hours: 3));
  }
}

class TelebirrPaymentParser extends BasePaymentParser {
  const TelebirrPaymentParser();

  @override
  PaymentProviderInfo get info => const PaymentProviderInfo(
        id: 'telebirr',
        name: 'Telebirr',
        kind: 'wallet',
        senderAliases: ['telebirr', '127'],
        parserVersion: 'telebirr-1',
        supported: true,
      );
}

/// EBirr-specific parser with independent templates for the common official
/// confirmation SMS shapes. Parsing is only a detection signal; the backend
/// decides verification/reward using trusted-device + receiving-account
/// evidence and the business coin rule.
class EbirrPaymentParser extends BasePaymentParser {
  const EbirrPaymentParser();

  @override
  PaymentProviderInfo get info => const PaymentProviderInfo(
        id: 'ebirr',
        name: 'Ebirr',
        kind: 'wallet',
        senderAliases: ['ebirr', 'e-birr'],
        parserVersion: 'ebirr-2',
        supported: true,
      );

  static final _headerPattern = RegExp(
    r'\[\s*[-–—]?\s*e-?birr(?:\s*[-–—][^\]]+)?\s*[-–—]?\s*\]',
    caseSensitive: false,
  );
  static final _otpPattern = RegExp(
    r'\b(otp|one[\s-]?time|verification\s*code|password|passcode|pin)\b',
    caseSensitive: false,
  );
  static final _otpDisclaimer = RegExp(
    r"(?:do\s+not|don'?t|never)\s+share.{0,40}\b(?:otp|pin|password)\b",
    caseSensitive: false,
  );
  static final _failurePattern = RegExp(
    r'\b(failed|unsuccessful|declined|rejected|cancell?ed|reversed|reversal|refund(?:ed)?|returned)\b',
    caseSensitive: false,
  );
  static final _outgoingPattern = RegExp(
    r'\b(debited|withdrawn|withdrawal|you\s+have\s+sent|you\s+sent|sent\s+to|transferred\s+to|you\s+have\s+transferred|paid\s+to|you\s+have\s+paid|you\s+paid|payment\s+of|charged|airtime|purchase(?:d)?)\b',
    caseSensitive: false,
  );
  static final _incomingPattern = RegExp(
    r'\b(you\s+have\s+received|you\s+received|received\s+from|credited|deposited|deposit|payment\s+received|transferred\s+to\s+you|sent\s+you|added\s+to\s+(?:your\s+|the\s+)?account)\b',
    caseSensitive: false,
  );

  /// Template 1: "[–EBIRR-KAAFI–] Ref:... Confirmed. ETB5 Received from Name (phone), Date: dd/MM/yy HH:mm:ss"
  bool _matchesConfirmationTemplate(String body, String lower) {
    return _headerPattern.hasMatch(body) &&
        RegExp(r'\bconfirmed\b', caseSensitive: false).hasMatch(lower) &&
        RegExp(r'\breceived\s+from\b', caseSensitive: false).hasMatch(lower);
  }

  /// Template 2: header/free-form EBirr credit alert ("You have received ETB ...
  /// from Name (phone)" / "Credited with ETB ..."). Outgoing and failed cues
  /// are rejected before template selection.
  bool _matchesCreditTemplate(String lower) {
    return RegExp(r'\b(you\s+have\s+received|you\s+received|credited|deposited|payment\s+received)\b',
            caseSensitive: false)
        .hasMatch(lower) &&
        RegExp(r'\b(etb|birr)\b', caseSensitive: false).hasMatch(lower);
  }

  static String? _normalizeAmount(String? raw) {
    if (raw == null) return null;
    var value = raw.trim().replaceAll(',', '');
    if (value.contains(',') && value.contains('.')) {
      value = value.replaceAll(',', '');
    }
    if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(value)) return null;
    final whole = value.split('.').first.replaceFirst(RegExp(r'^0+'), '');
    if ((whole.isEmpty ? '0' : whole) == '0') return null;
    return value;
  }

  static String? _extractAmount(String body) {
    // Never pick the post-transaction balance as the payment amount.
    final paymentPart = body
        .split(RegExp(r'\b(?:your\s+|new\s+)?(?:a/c\s+)?balance\s*(?:is)?\b', caseSensitive: false))
        .first;
    final patterns = <RegExp>[
      RegExp(r'(?:ETB|Birr)\s*[:#]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)', caseSensitive: false),
      RegExp(r'([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr)', caseSensitive: false),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(paymentPart);
      if (match == null) continue;
      final normalized = _normalizeAmount(match.group(1));
      if (normalized != null) return normalized;
    }
    return null;
  }

  static String? _extractReference(String body) {
    final patterns = <RegExp>[
      RegExp(
        r'\b(?:ref(?:erence)?|txn(?:\s*ref)?|trx|transaction(?:\s*(?:id|no\.?|number))?)\s*(?:no\.?|number|id|code)?\s*(?:is|[:#\-=])?\s*([A-Za-z0-9][A-Za-z0-9_\-]{3,39})',
        caseSensitive: false,
      ),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(body);
      if (match == null) continue;
      final ref = match.group(1)!.toUpperCase();
      if (!RegExp(r'\d').hasMatch(ref)) continue;
      if (const {'SUCCESS', 'FAILED', 'COMPLETED', 'PAYMENT', 'CONFIRMED'}.contains(ref)) continue;
      return ref;
    }
    return null;
  }

  static String? _extractCustomerName(String body) {
    final patterns = <RegExp>[
      RegExp(
        r"\b(?:received\s+from|from)\s+([A-Za-z][A-Za-z.'’\-]*(?:\s+[A-Za-z][A-Za-z.'’\-]*){0,6}?)\s*(?=\(|,|\s+on\b|\s+at\b|\s+with\b|$)",
        caseSensitive: false,
      ),
      RegExp(
        r"\b(?:payer|customer|sender)\s*[:\-]\s*([A-Za-z][A-Za-z.'’\-]*(?:\s+[A-Za-z][A-Za-z.'’\-]*){0,6})",
        caseSensitive: false,
      ),
    ];
    for (final pattern in patterns) {
      final match = pattern.firstMatch(body);
      if (match == null) continue;
      final name = match.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim();
      if (name.length < 2) continue;
      final lower = name.toLowerCase();
      if (const {'account', 'your account', 'customer', 'client', 'ebirr', 'wallet'}.contains(lower)) {
        continue;
      }
      if (RegExp(r'^\d').hasMatch(name)) continue;
      return name;
    }
    return null;
  }

  static String? _extractCustomerPhone(String body) {
    // Prefer the explicit parenthesised phone next to the sender name.
    final paren = RegExp(r'\(\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8})\s*\)').firstMatch(body);
    if (paren != null) {
      final normalized = normalizePhone(paren.group(1)!);
      if (RegExp(r'^\+251[79]\d{8}$').hasMatch(normalized)) return normalized;
    }
    final pattern = RegExp(r'(?<![\d])(?:\+?251|0)?[79]\d{8}(?![\d])');
    for (final match in pattern.allMatches(body)) {
      final normalized = normalizePhone(match.group(0)!);
      if (RegExp(r'^\+251[79]\d{8}$').hasMatch(normalized)) return normalized;
    }
    return null;
  }

  static ({DateTime? instant, String? dateOnly}) _extractDateInfo(String body) {
    // ISO date-time first.
    final iso = RegExp(
      r'(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?',
      caseSensitive: false,
    ).firstMatch(body);
    if (iso != null) {
      final date = _formatDateOnly(iso.group(1)!, iso.group(2)!, iso.group(3)!);
      if (iso.group(4) == null) return (instant: null, dateOnly: date);
      return (
        instant: _addisToUtc(
          iso.group(1)!,
          iso.group(2)!,
          iso.group(3)!,
          iso.group(4)!,
          iso.group(5)!,
          iso.group(6),
          iso.group(7),
        ),
        dateOnly: null,
      );
    }
    // EBirr uses DD/MM/YY or DD/MM/YYYY (and hyphen variants), optionally with time.
    final dmy = RegExp(
      r'(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:[,\s]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?',
      caseSensitive: false,
    ).firstMatch(body);
    if (dmy != null) {
      var yearRaw = dmy.group(3)!;
      if (yearRaw.length == 2) yearRaw = '20$yearRaw';
      final date = _formatDateOnly(yearRaw, dmy.group(2)!, dmy.group(1)!);
      if (dmy.group(4) == null) return (instant: null, dateOnly: date);
      return (
        instant: _addisToUtc(
          yearRaw,
          dmy.group(2)!,
          dmy.group(1)!,
          dmy.group(4)!,
          dmy.group(5)!,
          dmy.group(6),
          dmy.group(7),
        ),
        dateOnly: null,
      );
    }
    return (instant: null, dateOnly: null);
  }

  static String? _formatDateOnly(String yearRaw, String monthRaw, String dayRaw) {
    final year = int.tryParse(yearRaw);
    final month = int.tryParse(monthRaw);
    final day = int.tryParse(dayRaw);
    if (year == null || month == null || day == null) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    final check = DateTime.utc(year, month, day);
    if (check.year != year || check.month != month || check.day != day) return null;
    return '${year.toString().padLeft(4, '0')}-${month.toString().padLeft(2, '0')}-${day.toString().padLeft(2, '0')}';
  }

  static DateTime? _addisToUtc(
    String yearRaw,
    String monthRaw,
    String dayRaw,
    String hourRaw,
    String minuteRaw,
    String? secondRaw,
    String? ampm,
  ) {
    final year = int.tryParse(yearRaw);
    final month = int.tryParse(monthRaw);
    final day = int.tryParse(dayRaw);
    if (year == null || month == null || day == null) return null;
    var hour = int.tryParse(hourRaw) ?? 0;
    final minute = int.tryParse(minuteRaw) ?? 0;
    final second = int.tryParse(secondRaw ?? '') ?? 0;
    if (ampm != null) {
      final marker = ampm.toUpperCase();
      if (marker == 'PM' && hour < 12) hour += 12;
      if (marker == 'AM' && hour == 12) hour = 0;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    final local = DateTime.utc(year, month, day, hour, minute, second);
    if (local.year != year || local.month != month || local.day != day) return null;
    return local.subtract(const Duration(hours: 3));
  }

  @override
  PaymentParseResult parse(PaymentSms sms) {
    final body = sms.body.trim();
    if (body.isEmpty) {
      return PaymentParseResult.unrecognized(reason: 'EMPTY_MESSAGE', providerId: info.id);
    }
    final lower = body.toLowerCase();
    final amount = _extractAmount(body);
    if (amount == null) {
      return PaymentParseResult.unrecognized(reason: 'NO_AMOUNT', providerId: info.id);
    }
    final hasCredit = _incomingPattern.hasMatch(lower);
    final otp = _otpPattern.hasMatch(lower);
    if (otp && !(_otpDisclaimer.hasMatch(lower) && hasCredit && amount.isNotEmpty)) {
      return PaymentParseResult.ignored('NOT_A_PAYMENT', providerId: info.id);
    }
    if (_failurePattern.hasMatch(lower)) {
      return PaymentParseResult.ignored(
        hasCredit ? 'PAYMENT_FAILED' : 'PAYMENT_REVERSED',
        providerId: info.id,
      );
    }
    if (_outgoingPattern.hasMatch(lower)) {
      return PaymentParseResult.ignored('OUTGOING_PAYMENT', providerId: info.id);
    }
    // Independently testable templates.
    final templateMatched = _matchesConfirmationTemplate(body, lower) ||
        _matchesCreditTemplate(lower);
    if (!templateMatched || !hasCredit) {
      return PaymentParseResult.unrecognized(reason: 'NO_CREDIT_INDICATOR', providerId: info.id);
    }

    final ref = _extractReference(body);
    final dateInfo = _extractDateInfo(body);
    return PaymentParseResult.parsed(
      ParsedPayment(
        providerId: info.id,
        providerName: info.name,
        senderId: sms.sender.trim(),
        amountEtb: amount,
        direction: PaymentDirection.credit,
        successful: true,
        receivedAt: sms.receivedAt,
        transactionAt: dateInfo.instant,
        transactionDate: dateInfo.dateOnly,
        transactionTimeUnknown: dateInfo.dateOnly != null,
        transactionRef: ref,
        customerPhone: _extractCustomerPhone(body),
        customerName: _extractCustomerName(body),
        payerAccountMasked: BasePaymentParser.extractPayerAccountMasked(body),
        receiverName: BasePaymentParser.extractReceiverName(body),
        receiverAccount: BasePaymentParser.extractReceiverAccount(body),
        senderName: BasePaymentParser.extractBySenderName(body),
        receiptUrl: BasePaymentParser.extractReceiptUrl(body),
        parserVersion: parserVersion,
        referenceMissing: ref == null,
      ),
    );
  }
}

class CbePaymentParser extends BasePaymentParser {
  const CbePaymentParser();

  @override
  PaymentProviderInfo get info => const PaymentProviderInfo(
        id: 'cbe',
        name: 'Commercial Bank of Ethiopia',
        kind: 'bank',
        senderAliases: ['cbe', 'commercial bank'],
        parserVersion: 'cbe-2',
        supported: true,
      );
}

class AwashPaymentParser extends BasePaymentParser {
  const AwashPaymentParser();

  @override
  PaymentProviderInfo get info => const PaymentProviderInfo(
        id: 'awash',
        name: 'Awash Bank',
        kind: 'bank',
        senderAliases: ['awash'],
        parserVersion: 'awash-1',
        supported: true,
      );
}

class DashenPaymentParser extends BasePaymentParser {
  const DashenPaymentParser();

  @override
  PaymentProviderInfo get info => const PaymentProviderInfo(
        id: 'dashen',
        name: 'Dashen Bank',
        kind: 'bank',
        senderAliases: ['dashen'],
        parserVersion: 'dashen-1',
        supported: true,
      );
}

/// Generic credit parser configured per bank. Each bank is its own registered
/// provider with its own id and parser version; fixtures in tests cover the
/// currently implemented patterns. Real SMS formats should be confirmed with
/// the provider before production enablement.
class ConfiguredBankParser extends BasePaymentParser {
  const ConfiguredBankParser(this._info);

  final PaymentProviderInfo _info;

  @override
  PaymentProviderInfo get info => _info;
}

List<PaymentSmsParser> buildDefaultPaymentParsers() => const [
      TelebirrPaymentParser(),
      EbirrPaymentParser(),
      CbePaymentParser(),
      AwashPaymentParser(),
      DashenPaymentParser(),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'boa',
        name: 'Bank of Abyssinia',
        kind: 'bank',
        senderAliases: ['abyssinia', 'boa'],
        parserVersion: 'boa-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'wegagen',
        name: 'Wegagen Bank',
        kind: 'bank',
        senderAliases: ['wegagen'],
        parserVersion: 'wegagen-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'zemen',
        name: 'Zemen Bank',
        kind: 'bank',
        senderAliases: ['zemen'],
        parserVersion: 'zemen-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'hibret',
        name: 'Hibret Bank',
        kind: 'bank',
        senderAliases: ['hibret', 'united bank'],
        parserVersion: 'hibret-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'bunna',
        name: 'Bunna Bank',
        kind: 'bank',
        senderAliases: ['bunna'],
        parserVersion: 'bunna-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'berhan',
        name: 'Berhan Bank',
        kind: 'bank',
        senderAliases: ['berhan'],
        parserVersion: 'berhan-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'coop_oromia',
        name: 'Cooperative Bank of Oromia',
        kind: 'bank',
        senderAliases: ['coop', 'oromia', 'cbo'],
        parserVersion: 'coop-oromia-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'enat',
        name: 'Enat Bank',
        kind: 'bank',
        senderAliases: ['enat'],
        parserVersion: 'enat-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'ahadu',
        name: 'Ahadu Bank',
        kind: 'bank',
        senderAliases: ['ahadu'],
        parserVersion: 'ahadu-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'coopay',
        name: 'Coopay',
        kind: 'wallet',
        senderAliases: ['coopay'],
        parserVersion: 'coopay-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'siinqee',
        name: 'Siinqee',
        kind: 'wallet',
        senderAliases: ['siinqee'],
        parserVersion: 'siinqee-1',
        supported: true,
      )),
      ConfiguredBankParser(PaymentProviderInfo(
        id: 'zamzam',
        name: 'ZamZam Bank',
        kind: 'bank',
        senderAliases: ['zamzam', 'zam zam'],
        parserVersion: 'zamzam-1',
        supported: true,
      )),
    ];

class PaymentProviderRegistry {
  PaymentProviderRegistry({List<PaymentSmsParser>? parsers})
      : _parsers = parsers ?? buildDefaultPaymentParsers();

  final List<PaymentSmsParser> _parsers;

  List<PaymentSmsParser> get parsers => List.unmodifiable(_parsers);

  List<PaymentProviderInfo> get providers =>
      _parsers.map((parser) => parser.info).toList(growable: false);

  PaymentSmsParser? parserById(String providerId) {
    for (final parser in _parsers) {
      if (parser.info.id == providerId.toLowerCase()) return parser;
    }
    return null;
  }

  /// Finds the provider with the longest matching sender alias. Returns null
  /// for unknown senders — those messages are never guessed.
  PaymentSmsParser? parserForSender(String sender) {
    final normalized = sender.trim().toLowerCase();
    if (normalized.isEmpty) return null;
    PaymentSmsParser? best;
    var bestLength = 0;
    for (final parser in _parsers) {
      for (final alias in parser.info.senderAliases) {
        if (normalized.contains(alias.toLowerCase()) && alias.length > bestLength) {
          best = parser;
          bestLength = alias.length;
        }
      }
    }
    return best;
  }

  /// Parses an incoming SMS using the provider that owns the sender id.
  PaymentParseResult parse(
    PaymentSms sms, {
    Set<String>? enabledProviderIds,
  }) {
    final parser = parserForSender(sms.sender);
    if (parser == null) {
      return const PaymentParseResult.unrecognized(reason: 'UNKNOWN_SENDER');
    }
    if (enabledProviderIds != null &&
        !enabledProviderIds.contains(parser.info.id)) {
      return PaymentParseResult.ignored(
        'PROVIDER_DISABLED',
        providerId: parser.info.id,
      );
    }
    return parser.parse(sms);
  }
}
