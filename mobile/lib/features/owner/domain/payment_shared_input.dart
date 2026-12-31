import 'payment_models.dart';
import 'payment_providers.dart';
import 'payment_scan.dart';
import 'reference_ambiguity.dart';

/// Hard limits for untrusted shared/pasted input. Native Android also enforces
/// these before copying or passing content to Dart.
const int maxSharedPaymentTextLength = 4000;
const int maxSharedPaymentImageBytes = 10 * 1024 * 1024;

enum SharedTextParseStatus {
  /// A valid incoming credit message; only structured fields are prefilled.
  parsed,

  /// The customer shared their own outgoing payment message. Keep blocked.
  outgoingPayerMessage,

  /// Other ignored messages (failed, reversed, OTP/promo, provider disabled).
  blocked,

  /// Could not recognize the message; manual entry is allowed.
  unrecognized,
}

class SharedPaymentPrefill {
  const SharedPaymentPrefill({
    required this.providerId,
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
  });

  final String providerId;
  final String? transactionRef;

  /// O/0 OCR ambiguity metadata. The extracted reference is never rewritten
  /// automatically; the user must confirm before submission.
  final ReferenceAmbiguity? referenceAmbiguity;

  bool get referenceNeedsConfirmation => referenceAmbiguity != null;
  final String? amountEtb;

  /// Null when the shared/pasted text has no date. Never defaults to "now".
  final DateTime? transactionAt;

  /// Addis calendar date YYYY-MM-DD when the message only has a date.
  final String? transactionDate;
  final bool transactionTimeUnknown;
  final String? payerName;
  final String? payerPhone;
  final String? payerAccountMasked;

  /// Only values actually found in the message, never business configuration.
  final String? receiverName;
  final String? receiverAccountMasked;

  /// Official receipt link found in the SMS; the app never opens it.
  final String? receiptUrl;
}

class SharedTextParseResult {
  const SharedTextParseResult._({
    required this.status,
    this.prefill,
    this.reason,
    this.providerId,
  });

  const SharedTextParseResult.parsed(
    SharedPaymentPrefill prefill, {
    String? providerId,
  }) : this._(status: SharedTextParseStatus.parsed, prefill: prefill, providerId: providerId);

  const SharedTextParseResult.outgoing({String? providerId})
      : this._(
          status: SharedTextParseStatus.outgoingPayerMessage,
          reason: 'OUTGOING_PAYMENT',
          providerId: providerId,
        );

  const SharedTextParseResult.blocked(String reason, {String? providerId})
      : this._(status: SharedTextParseStatus.blocked, reason: reason, providerId: providerId);

  const SharedTextParseResult.unrecognized(String reason, {String? providerId})
      : this._(
          status: SharedTextParseStatus.unrecognized,
          reason: reason,
          providerId: providerId,
        );

  final SharedTextParseStatus status;
  final SharedPaymentPrefill? prefill;
  final String? reason;
  final String? providerId;
}

/// Parses shared or pasted text through the existing provider SMS parsers.
///
/// This is still untrusted scan input: it never creates an SMS fingerprint,
/// never touches the SMS outbox, and only returns editable form prefill values.
abstract final class SharedTextPaymentParser {
  static SharedTextParseResult parse(
    String rawText,
    PaymentProviderRegistry registry,
  ) {
    final text = rawText.trim();
    if (text.isEmpty) {
      return const SharedTextParseResult.unrecognized('EMPTY_MESSAGE');
    }
    if (text.length > maxSharedPaymentTextLength) {
      return const SharedTextParseResult.blocked('TEXT_TOO_LONG');
    }

    final match = _detectProvider(text, registry);
    if (match == null) {
      return const SharedTextParseResult.unrecognized('UNKNOWN_PROVIDER');
    }
    if (match.ambiguous) {
      return const SharedTextParseResult.unrecognized('AMBIGUOUS_PROVIDER');
    }
    final parser = match.parser!;
    final sender = parser.info.senderAliases.isNotEmpty
        ? parser.info.senderAliases.first
        : parser.info.id;
    final result = parser.parse(
      PaymentSms(
        sender: sender,
        body: text,
        receivedAt: DateTime.now().toUtc(),
      ),
    );
    switch (result.status) {
      case PaymentParseStatus.parsed:
        final payment = result.payment!;
        // Change A: never fall back to "now". Only use a date actually found
        // in the shared/pasted text, otherwise leave null for bad-date review.
        final parsedDate = payment.transactionAt ?? BasePaymentParser.extractDate(text);
        // Provider parsers own extraction, but tolerate OCR/paste whitespace by
        // falling back to the shared reference extractor when a value is absent.
        final rawRef = payment.transactionRef ??
            normalizeScanReference(BasePaymentParser.extractReference(text));
        return SharedTextParseResult.parsed(
          SharedPaymentPrefill(
            providerId: payment.providerId,
            transactionRef: rawRef,
            amountEtb: payment.amountEtb,
            transactionAt: parsedDate,
            transactionDate: payment.transactionDate,
            transactionTimeUnknown: payment.transactionTimeUnknown,
            payerName: payment.customerName,
            payerPhone: payment.customerPhone,
            payerAccountMasked: payment.payerAccountMasked,
            receiverName: payment.receiverName,
            receiverAccountMasked: payment.receiverAccount,
            receiptUrl: payment.receiptUrl,
            referenceAmbiguity: analyzeReferenceAmbiguity(
              rawRef,
              providerId: payment.providerId,
            ),
          ),
          providerId: payment.providerId,
        );
      case PaymentParseStatus.ignored:
        if (result.reason == 'OUTGOING_PAYMENT') {
          return SharedTextParseResult.outgoing(providerId: parser.info.id);
        }
        return SharedTextParseResult.blocked(
          result.reason ?? 'PAYMENT_BLOCKED',
          providerId: parser.info.id,
        );
      case PaymentParseStatus.unrecognized:
        return SharedTextParseResult.unrecognized(
          result.reason ?? 'UNRECOGNIZED_PAYMENT_MESSAGE',
          providerId: parser.info.id,
        );
    }
  }

  static _ProviderMatch? _detectProvider(
    String text,
    PaymentProviderRegistry registry,
  ) {
    final lower = text.toLowerCase();
    final scores = <String, int>{};
    final parsersById = <String, PaymentSmsParser>{};
    for (final parser in registry.parsers) {
      final info = parser.info;
      final aliases = <String>[
        info.name,
        ...info.senderAliases,
      ]
          .map((value) => value.trim().toLowerCase())
          .where((value) => value.length >= 3 && RegExp(r'[a-z]').hasMatch(value))
          .toSet();
      var best = 0;
      for (final alias in aliases) {
        final pattern = RegExp(
          '(?<![a-z0-9])${RegExp.escape(alias)}(?![a-z0-9])',
          caseSensitive: false,
        );
        if (pattern.hasMatch(lower) && alias.length > best) {
          best = alias.length;
        }
      }
      if (best > 0) {
        scores[info.id] = best;
        parsersById[info.id] = parser;
      }
    }
    if (scores.isEmpty) return null;
    final sorted = scores.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));
    if (sorted.length > 1 && sorted[0].value == sorted[1].value) {
      return const _ProviderMatch.ambiguous();
    }
    return _ProviderMatch.found(parsersById[sorted.first.key]!);
  }
}

class _ProviderMatch {
  const _ProviderMatch.found(this.parser) : ambiguous = false;
  const _ProviderMatch.ambiguous()
      : parser = null,
        ambiguous = true;

  final PaymentSmsParser? parser;
  final bool ambiguous;
}
