import 'reference_ambiguity.dart';

// Domain models for WAFA Smart Payment Rewards.
//
// All models are immutable. Money is kept as exact decimal strings — never
// doubles — and the backend remains the authority for verification and coin
// calculation.

enum PaymentParseStatus {
  /// A credit payment notification was understood and is eligible for upload.
  parsed,

  /// Understood, but not eligible (debit, failed, reversed, OTP, disabled…).
  ignored,

  /// Known or unknown sender but the message format was not understood.
  unrecognized,
}

enum PaymentDirection { credit, debit }

/// Message-level classification used by provider parsers and the server's
/// verification/review workflow.
enum PaymentSmsClassification {
  incomingPayment('INCOMING_PAYMENT'),
  outgoingPayment('OUTGOING_PAYMENT'),
  paymentReversal('PAYMENT_REVERSAL'),
  paymentFailed('PAYMENT_FAILED'),
  otpOnly('OTP_ONLY'),
  unknown('UNKNOWN');

  const PaymentSmsClassification(this.apiValue);
  final String apiValue;

  static PaymentSmsClassification fromApi(String? value) => switch (value) {
        'INCOMING_PAYMENT' => incomingPayment,
        'OUTGOING_PAYMENT' => outgoingPayment,
        'PAYMENT_REVERSAL' => paymentReversal,
        'PAYMENT_FAILED' => paymentFailed,
        'OTP_ONLY' => otpOnly,
        _ => unknown,
      };
}

class PaymentSms {
  const PaymentSms({
    required this.sender,
    required this.body,
    required this.receivedAt,
  });

  final String sender;
  final String body;
  final DateTime receivedAt;
}

class ParsedPayment {
  const ParsedPayment({
    required this.providerId,
    required this.providerName,
    required this.senderId,
    required this.amountEtb,
    required this.direction,
    required this.successful,
    required this.receivedAt,
    required this.parserVersion,
    this.transactionRef,
    this.customerPhone,
    this.customerName,
    this.merchantInfo,
    this.transactionAt,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    this.referenceMissing = false,
    this.payerAccountMasked,
    this.receiverName,
    this.receiverAccount,
    this.senderName,
    this.receiptUrl,
    this.classification = PaymentSmsClassification.incomingPayment,
    this.parserTemplate,
    this.parserConfidence,
    this.parserReason,
    this.currency,
    this.originalSms,
    this.rawSmsHash,
  });

  final String providerId;
  final String providerName;
  final String senderId;

  /// Exact ETB decimal string matching `^\d{1,10}(\.\d{1,2})?$`.
  final String amountEtb;
  final PaymentDirection direction;
  final bool successful;
  final DateTime receivedAt;
  final DateTime? transactionAt;

  /// Addis calendar date `YYYY-MM-DD` when the SMS has a date but no time.
  final String? transactionDate;
  final bool transactionTimeUnknown;
  final String? transactionRef;
  final String? customerPhone;
  final String? customerName;
  final String? merchantInfo;
  final String parserVersion;
  final bool referenceMissing;
  final String? payerAccountMasked;
  final String? receiverName;
  final String? receiverAccount;

  /// Optional `by <name>` sender hint (for example ZamZam). Never used as a
  /// customer identity; the backend only checks it against business names.
  final String? senderName;
  final String? receiptUrl;
  final PaymentSmsClassification classification;
  final String? parserTemplate;
  final double? parserConfidence;
  final String? parserReason;
  final String? currency;

  /// Original SMS text when a parser returns it; never persisted in the
  /// normal parsed-payment outbox (privacy).
  final String? originalSms;

  /// SHA-256 fingerprint of sender + normalized body for deduplication.
  final String? rawSmsHash;

  bool get eligibleForAutoReward =>
      direction == PaymentDirection.credit &&
      successful &&
      transactionRef != null &&
      classification == PaymentSmsClassification.incomingPayment;

  /// Possible OCR O/0 ambiguity; the reference itself is never auto-corrected.
  ReferenceAmbiguity? get referenceAmbiguity =>
      analyzeReferenceAmbiguity(transactionRef, providerId: providerId);

  bool get referenceNeedsConfirmation => referenceAmbiguity != null;
}

class PaymentParseResult {
  const PaymentParseResult._(
    this.status, {
    this.payment,
    this.reason,
    this.providerId,
    this.classification = PaymentSmsClassification.unknown,
    this.parserTemplate,
    this.parserConfidence,
    this.originalSms,
  });

  PaymentParseResult.parsed(ParsedPayment payment)
      : this._(
          PaymentParseStatus.parsed,
          payment: payment,
          providerId: payment.providerId,
          classification: payment.classification,
          parserTemplate: payment.parserTemplate,
          parserConfidence: payment.parserConfidence,
          originalSms: payment.originalSms,
        );

  const PaymentParseResult.ignored(
    String reason, {
    String? providerId,
    PaymentSmsClassification classification = PaymentSmsClassification.unknown,
    String? parserTemplate,
    double? parserConfidence,
    String? originalSms,
  }) : this._(
          PaymentParseStatus.ignored,
          reason: reason,
          providerId: providerId,
          classification: classification,
          parserTemplate: parserTemplate,
          parserConfidence: parserConfidence,
          originalSms: originalSms,
        );

  const PaymentParseResult.unrecognized({
    String? reason,
    String? providerId,
    PaymentSmsClassification classification = PaymentSmsClassification.unknown,
    String? parserTemplate,
    double? parserConfidence,
    String? originalSms,
  }) : this._(
          PaymentParseStatus.unrecognized,
          reason: reason,
          providerId: providerId,
          classification: classification,
          parserTemplate: parserTemplate,
          parserConfidence: parserConfidence,
          originalSms: originalSms,
        );

  final PaymentParseStatus status;
  final ParsedPayment? payment;
  final String? reason;
  final String? providerId;
  final PaymentSmsClassification classification;
  final String? parserTemplate;
  final double? parserConfidence;
  final String? originalSms;
}

class PaymentProviderInfo {
  const PaymentProviderInfo({
    required this.id,
    required this.name,
    required this.kind,
    required this.senderAliases,
    required this.parserVersion,
    required this.supported,
  });

  final String id;
  final String name;
  final String kind;
  final List<String> senderAliases;
  final String parserVersion;
  final bool supported;
}

// Server payment record (PaymentResponse).
class PaymentItem {
  const PaymentItem({
    required this.id,
    required this.businessId,
    required this.providerId,
    required this.providerName,
    required this.senderId,
    required this.amountEtb,
    required this.transactionAt,
    required this.receivedAt,
    required this.status,
    required this.verificationStatus,
    required this.matchStatus,
    required this.rewardStatus,
    required this.coinsAwarded,
    this.rewardReason,
    this.evidenceStatus = 'NOT_PROVIDED',
    required this.createdAt,
    required this.updatedAt,
    this.transactionRef,
    this.customerPhone,
    this.customerName,
    this.merchantInfo,
    this.customerId,
    this.customerCode,
    this.walletBalance,
    this.transactionId,
    this.duplicateOfId,
    this.failureReason,
    this.resolutionNote,
    this.autoMatchedByName = false,
    this.payerAliasId,
    this.source = 'SMS',
    this.scannedByUserId,
    this.scannedByName,
    this.scannedAt,
    this.receiverName,
    this.receiverAccountMasked,
    this.smsMatchedAt,
    this.smsMatched = true,
    this.receiverMatchStatus,
    this.classification,
    this.parserTemplate,
    this.parserConfidence,
    this.parserReason,
    this.currency,
    this.scanStatus = 'NEEDS_OWNER_REVIEW',
    this.scanDateIssue,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    this.payerName,
    this.payerPhone,
    this.matchedCustomerId,
    this.matchedCustomerName,
    this.matchedCustomerPhone,
    this.receiptUrl,
    this.receiptVerification,
    this.similarPayments = const [],
    this.priorRewardedPayments = const [],
    this.ownerEvidenceTrusted,
    this.ownerEvidenceStatus,
    this.customerPayerEvidencePresent = false,
    this.customerPayerEvidenceStatus,
    this.customerPayerEvidenceAwaitingOwner = false,
    this.fsOrderId,
    this.fsNo,
    this.fsOrderStatus,
    this.fsOrderGuestName,
    this.fsOrderCustomerId,
    this.fsOrderOrderInfo,
    this.workflowStage,
    this.customerEvidenceMatched = false,
  });

  final String id;
  final String businessId;
  final String providerId;
  final String providerName;
  final String senderId;
  final String? transactionRef;
  final String amountEtb;
  final DateTime transactionAt;
  final DateTime receivedAt;
  final String? customerPhone;
  final String? customerName;
  final String? merchantInfo;
  final String status;
  final String verificationStatus;
  final String matchStatus;
  final String rewardStatus;
  final String? rewardReason;
  final String evidenceStatus;
  final String? customerId;
  final String? customerCode;
  final int? walletBalance;
  final String? transactionId;
  final int coinsAwarded;
  final String? duplicateOfId;
  final String? failureReason;
  final String? resolutionNote;
  final bool autoMatchedByName;
  final String? payerAliasId;
  final String source; // SMS | SCAN | MANUAL
  final String? scannedByUserId;
  final String? scannedByName;
  final DateTime? scannedAt;
  final String? receiverName;
  final String? receiverAccountMasked;
  final DateTime? smsMatchedAt;
  final bool smsMatched;
  final String? receiverMatchStatus;
  final String? classification;
  final String? parserTemplate;
  final double? parserConfidence;
  final String? parserReason;
  final String? currency;
  final String scanStatus;

  /// MISSING | FUTURE | TOO_OLD for scans whose date needs review.
  final String? scanDateIssue;

  /// Addis calendar date YYYY-MM-DD when the payment message only had a date.
  final String? transactionDate;
  final bool transactionTimeUnknown;

  /// Detected payer identity from SMS/OCR — never proof of a matched customer.
  final String? payerName;
  final String? payerPhone;

  /// Matched WAFA customer (separate from detected payer).
  final String? matchedCustomerId;
  final String? matchedCustomerName;
  final String? matchedCustomerPhone;

  /// Receipt link captured from SMS/photo/QR. Untrusted display data: the
  /// detail screen only makes it tappable through the official host allowlist.
  final String? receiptUrl;
  final ReceiptVerification? receiptVerification;
  final List<PaymentCandidate> similarPayments;
  final List<PaymentCandidate> priorRewardedPayments;
  final DateTime createdAt;
  final DateTime updatedAt;

  /// Explicit dual-SMS evidence state returned by the backend.
  final bool? ownerEvidenceTrusted;
  final String? ownerEvidenceStatus;
  final bool customerPayerEvidencePresent;
  final String? customerPayerEvidenceStatus;
  final bool customerPayerEvidenceAwaitingOwner;

  /// Mandatory FS No (hotel order id) link and explicit workflow state.
  final String? fsOrderId;
  final String? fsNo;
  final String? fsOrderStatus;
  final String? fsOrderGuestName;
  final String? fsOrderCustomerId;
  final String? fsOrderOrderInfo;
  final String? workflowStage;
  final bool customerEvidenceMatched;

  bool get isRewarded => rewardStatus == 'REWARDED' || status == 'REWARDED';
  bool get isNoReward => rewardStatus == 'NO_REWARD';
  bool get isRewardFailed => rewardStatus == 'REWARD_FAILED';
  bool get isReversed => status == 'REVERSED' || rewardStatus == 'REVERSED';
  bool get isVerified => verificationStatus == 'VERIFIED';
  bool get isPaymentFailed => status == 'FAILED';
  bool get isPendingConfirmation => status == 'PENDING_CONFIRMATION';
  bool get isManualReviewStatus => status == 'MANUAL_REVIEW';
  bool get isMismatchedStatus => status == 'MISMATCHED';
  bool get hasTrustedOwnerEvidence => ownerEvidenceTrusted ?? smsMatched;
  bool get hasFsOrder => fsOrderId != null && fsNo != null && fsNo!.trim().isNotEmpty;
  bool get waitingOwnerEvidence => workflowStage == 'WAITING_OWNER_EVIDENCE';
  bool get waitingCustomerEvidence => workflowStage == 'WAITING_CUSTOMER_EVIDENCE';
  bool get waitingCustomerIdentification =>
      workflowStage == 'WAITING_CUSTOMER_IDENTIFICATION';
  bool get waitingFsNo => workflowStage == 'WAITING_FS_NO';
  bool get readyForReward => workflowStage == 'READY_FOR_REWARD';
  bool get isMatched => matchStatus != 'UNMATCHED' && customerId != null;
  bool get needsCustomer => !isMatched && status != 'IGNORED' && status != 'DUPLICATE';
  bool get isIgnored => status == 'IGNORED';
  bool get isDuplicate => status == 'DUPLICATE';

  /// A reward retry is only valid for a verified payment whose reward hit a
  /// genuine recoverable processing failure. NO_REWARD is terminal/no-retry.
  bool get canRetryReward =>
      isVerified &&
      isMatched &&
      hasFsOrder &&
      isRewardFailed &&
      !isReversed &&
      !isIgnored &&
      !isDuplicate;

  factory PaymentItem.fromJson(Map<String, dynamic> json) => PaymentItem(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        providerId: json['providerId'] as String? ?? '',
        providerName: json['providerName'] as String? ?? '',
        senderId: json['senderId'] as String? ?? '',
        transactionRef: json['transactionRef'] as String?,
        amountEtb: (json['amountEtb'] ?? '0').toString(),
        transactionAt: DateTime.tryParse(json['transactionAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        receivedAt: DateTime.tryParse(json['receivedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        customerPhone: json['customerPhone'] as String?,
        customerName: json['customerName'] as String?,
        merchantInfo: json['merchantInfo'] as String?,
        status: json['status'] as String? ?? 'PENDING',
        verificationStatus: json['verificationStatus'] as String? ?? 'UNVERIFIED',
        matchStatus: json['matchStatus'] as String? ?? 'UNMATCHED',
        rewardStatus: json['rewardStatus'] as String? ?? 'NOT_PROCESSED',
        rewardReason: json['rewardReason'] as String?,
        evidenceStatus: json['evidenceStatus'] as String? ?? 'NOT_PROVIDED',
        customerId: json['customerId'] as String?,
        customerCode: json['customerCode'] as String?,
        walletBalance: (json['walletBalance'] as num?)?.toInt(),
        transactionId: json['transactionId'] as String?,
        coinsAwarded: (json['coinsAwarded'] as num?)?.toInt() ?? 0,
        duplicateOfId: json['duplicateOfId'] as String?,
        failureReason: json['failureReason'] as String?,
        resolutionNote: json['resolutionNote'] as String?,
        autoMatchedByName: json['autoMatchedByName'] as bool? ??
            (json['matchStatus'] as String? ?? '') == 'LEARNED_NAME',
        payerAliasId: json['payerAliasId'] as String?,
        source: json['source'] as String? ?? 'SMS',
        scannedByUserId: json['scannedByUserId'] as String?,
        scannedByName: json['scannedByName'] as String?,
        scannedAt: DateTime.tryParse(json['scannedAt'] as String? ?? '')?.toUtc(),
        receiverName: json['receiverName'] as String?,
        receiverAccountMasked: json['receiverAccountMasked'] as String?,
        smsMatchedAt: DateTime.tryParse(json['smsMatchedAt'] as String? ?? '')?.toUtc(),
        smsMatched: json['smsMatched'] as bool? ??
            ((json['source'] as String? ?? 'SMS') == 'SMS' || json['smsMatchedAt'] != null),
        receiverMatchStatus: json['receiverMatchStatus'] as String?,
        classification: json['classification'] as String?,
        parserTemplate: json['parserTemplate'] as String?,
        parserConfidence: (json['parserConfidence'] as num?)?.toDouble(),
        parserReason: json['parserReason'] as String?,
        currency: json['currency'] as String?,
        scanStatus: json['scanStatus'] as String? ?? 'NEEDS_OWNER_REVIEW',
        scanDateIssue: json['scanDateIssue'] as String?,
        transactionDate: json['transactionDate'] as String?,
        transactionTimeUnknown: json['transactionTimeUnknown'] as bool? ?? false,
        payerName: json['payerName'] as String? ?? json['customerName'] as String?,
        payerPhone: json['payerPhone'] as String? ?? json['customerPhone'] as String?,
        matchedCustomerId:
            json['matchedCustomerId'] as String? ?? json['customerId'] as String?,
        matchedCustomerName: json['matchedCustomerName'] as String?,
        matchedCustomerPhone: json['matchedCustomerPhone'] as String?,
        receiptUrl: json['receiptUrl'] as String?,
        receiptVerification: json['receiptVerification'] is Map
            ? ReceiptVerification.fromJson(
                Map<String, dynamic>.from(json['receiptVerification'] as Map),
              )
            : null,
        similarPayments: ((json['similarPayments'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(PaymentCandidate.fromJson)
            .toList(growable: false),
        priorRewardedPayments:
            ((json['priorRewardedPayments'] as List<dynamic>?) ?? const [])
                .whereType<Map<String, dynamic>>()
                .map(PaymentCandidate.fromJson)
                .toList(growable: false),
        createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        updatedAt: DateTime.tryParse(json['updatedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        ownerEvidenceTrusted: json['ownerEvidenceTrusted'] as bool? ??
            (json['ownerReceiverEvidence'] is Map
                ? (json['ownerReceiverEvidence'] as Map)['trusted'] as bool?
                : null),
        ownerEvidenceStatus: json['ownerReceiverEvidence'] is Map
            ? (json['ownerReceiverEvidence'] as Map)['status'] as String?
            : null,
        customerPayerEvidencePresent: json['customerPayerEvidence'] is Map &&
            (json['customerPayerEvidence'] as Map)['present'] == true,
        customerPayerEvidenceStatus: json['customerPayerEvidence'] is Map
            ? (json['customerPayerEvidence'] as Map)['status'] as String?
            : null,
        customerPayerEvidenceAwaitingOwner: json['customerPayerEvidence'] is Map &&
            (json['customerPayerEvidence'] as Map)['awaitingOwnerConfirmation'] == true,
        fsOrderId: json['fsOrderId'] as String?,
        fsNo: json['fsNo'] as String?,
        fsOrderStatus: json['fsOrderStatus'] as String?,
        fsOrderGuestName: json['fsOrderGuestName'] as String?,
        fsOrderCustomerId: json['fsOrderCustomerId'] as String?,
        fsOrderOrderInfo: json['fsOrderOrderInfo'] as String?,
        workflowStage: json['workflowStage'] as String?,
        customerEvidenceMatched: json['customerEvidenceMatched'] as bool? ?? false,
      );
}

/// WAFA-managed FS No (hotel Order ID) record for mandatory payment linking.
class PaymentFsOrder {
  const PaymentFsOrder({
    required this.id,
    required this.businessId,
    required this.fsNo,
    required this.active,
    required this.eligible,
    required this.orderStatus,
    this.customerId,
    this.customerName,
    this.customerPhone,
    this.guestName,
    this.orderInfo,
    this.externalSource = 'MANUAL',
    this.externalReference,
    this.linkedPaymentId,
    this.linkedPaymentStatus,
    this.linkedPaymentRewardStatus,
    this.linkedPaymentRef,
    this.linkedPaymentAmountEtb,
    this.createdAt,
    this.updatedAt,
  });

  final String id;
  final String businessId;
  final String fsNo;
  final String? customerId;
  final String? customerName;
  final String? customerPhone;
  final String? guestName;
  final String? orderInfo;
  final String orderStatus;
  final bool active;
  final bool eligible;
  final String externalSource;
  final String? externalReference;
  final String? linkedPaymentId;
  final String? linkedPaymentStatus;
  final String? linkedPaymentRewardStatus;
  final String? linkedPaymentRef;
  final String? linkedPaymentAmountEtb;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  factory PaymentFsOrder.fromJson(Map<String, dynamic> json) {
    final linked = json['linkedPayment'] is Map
        ? Map<String, dynamic>.from(json['linkedPayment'] as Map)
        : null;
    return PaymentFsOrder(
      id: json['id'] as String,
      businessId: json['businessId'] as String? ?? '',
      fsNo: json['fsNo'] as String? ?? '',
      customerId: json['customerId'] as String?,
      customerName: json['customerName'] as String?,
      customerPhone: json['customerPhone'] as String?,
      guestName: json['guestName'] as String?,
      orderInfo: json['orderInfo'] as String?,
      orderStatus: json['orderStatus'] as String? ?? 'OPEN',
      active: json['active'] as bool? ?? true,
      eligible: json['eligible'] as bool? ?? (json['active'] as bool? ?? true),
      externalSource: json['externalSource'] as String? ?? 'MANUAL',
      externalReference: json['externalReference'] as String?,
      linkedPaymentId:
          linked?['id'] as String? ?? json['linkedPaymentId'] as String?,
      linkedPaymentStatus: linked?['status'] as String?,
      linkedPaymentRewardStatus: linked?['rewardStatus'] as String?,
      linkedPaymentRef: linked?['transactionRef'] as String?,
      linkedPaymentAmountEtb: linked?['amountEtb']?.toString(),
      createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '')?.toUtc(),
      updatedAt: DateTime.tryParse(json['updatedAt'] as String? ?? '')?.toUtc(),
    );
  }
}

class PaymentEvidenceItem {
  const PaymentEvidenceItem({
    required this.id,
    required this.paymentId,
    required this.businessId,
    required this.evidenceMatchStatus,
    this.evidenceRole,
    required this.imageUrl,
    required this.imageMimeType,
    required this.imageSize,
    required this.ocrExtractedData,
    this.ocrText,
    required this.ocrConfidence,
    required this.mismatchReasons,
    required this.missingFields,
    required this.comparisonResults,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String paymentId;
  final String businessId;
  final String evidenceMatchStatus;
  final String? evidenceRole;
  final String imageUrl;
  final String imageMimeType;
  final int imageSize;
  final Map<String, dynamic>? ocrExtractedData;

  /// Raw OCR text from the last OCR pass. Shown to the owner to verify/crop.
  final String? ocrText;
  final double? ocrConfidence;
  final List<String> mismatchReasons;
  final List<String> missingFields;
  final List<Map<String, dynamic>> comparisonResults;
  final DateTime createdAt;
  final DateTime updatedAt;

  bool get isPending => evidenceMatchStatus == 'PENDING' || evidenceMatchStatus == 'PROCESSING';
  bool get isProcessing => evidenceMatchStatus == 'PROCESSING';
  bool get isMatched => evidenceMatchStatus == 'MATCHED';
  bool get isMismatched => evidenceMatchStatus == 'MISMATCHED';
  bool get isManualReview => evidenceMatchStatus == 'MANUAL_REVIEW';
  bool get isOcrFailed => evidenceMatchStatus == 'OCR_FAILED';
  bool get isCustomerPayerEvidence =>
      evidenceRole == 'CUSTOMER_PAYER_EVIDENCE' ||
      ocrExtractedData?['evidenceRole'] == 'CUSTOMER_PAYER_EVIDENCE' ||
      ocrExtractedData?['direction'] == 'OUTGOING';
  bool get isOwnerReceiverEvidence =>
      evidenceRole == 'OWNER_RECEIVER_EVIDENCE' ||
      ocrExtractedData?['evidenceRole'] == 'OWNER_RECEIVER_EVIDENCE';
  bool get canRetryOcr =>
      evidenceMatchStatus == 'PENDING' ||
      evidenceMatchStatus == 'OCR_FAILED' ||
      evidenceMatchStatus == 'MANUAL_REVIEW';

  factory PaymentEvidenceItem.fromJson(Map<String, dynamic> json) => PaymentEvidenceItem(
        id: json['id'] as String,
        paymentId: json['paymentId'] as String,
        businessId: json['businessId'] as String,
        evidenceMatchStatus: json['evidenceMatchStatus'] as String? ?? 'PENDING',
        evidenceRole: json['evidenceRole'] as String?,
        imageUrl: json['imageUrl'] as String? ?? '',
        imageMimeType: json['imageMimeType'] as String? ?? 'image/png',
        imageSize: (json['imageSize'] as num?)?.toInt() ?? 0,
        ocrExtractedData: json['ocrExtractedData'] is Map
            ? Map<String, dynamic>.from(json['ocrExtractedData'] as Map)
            : null,
        ocrText: json['ocrText'] is String
            ? json['ocrText'] as String
            : (json['ocrExtractedData'] is Map &&
                    (json['ocrExtractedData'] as Map)['ocrText'] is String
                ? (json['ocrExtractedData'] as Map)['ocrText'] as String
                : null),
        ocrConfidence: (json['ocrConfidence'] as num?)?.toDouble(),
        mismatchReasons: ((json['mismatchReasons'] as List<dynamic>?) ?? const [])
            .whereType<String>()
            .toList(growable: false),
        missingFields: ((json['missingFields'] as List<dynamic>?) ?? const [])
            .whereType<String>()
            .toList(growable: false),
        comparisonResults: ((json['comparisonResults'] as List<dynamic>?) ?? const [])
            .whereType<Map>()
            .map((row) => Map<String, dynamic>.from(row))
            .toList(growable: false),
        createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        updatedAt: DateTime.tryParse(json['updatedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
      );
}

class PaymentEvidenceSummary {
  const PaymentEvidenceSummary({
    required this.paymentId,
    required this.evidenceStatus,
    required this.items,
  });

  final String paymentId;
  final String evidenceStatus;
  final List<PaymentEvidenceItem> items;

  PaymentEvidenceItem? get latest => items.isEmpty ? null : items.first;

  factory PaymentEvidenceSummary.fromJson(Map<String, dynamic> json) => PaymentEvidenceSummary(
        paymentId: json['paymentId'] as String? ?? '',
        evidenceStatus: json['evidenceStatus'] as String? ?? 'NOT_PROVIDED',
        items: ((json['data'] as List<dynamic>?) ?? const [])
            .whereType<Map>()
            .map((row) => PaymentEvidenceItem.fromJson(Map<String, dynamic>.from(row)))
            .toList(growable: false),
      );
}

class PaymentCandidate {
  const PaymentCandidate({
    required this.id,
    required this.businessId,
    required this.providerId,
    required this.providerName,
    required this.amountEtb,
    required this.transactionAt,
    required this.receivedAt,
    required this.status,
    required this.verificationStatus,
    required this.source,
    required this.smsMatched,
    required this.scanStatus,
    this.transactionRef,
    this.customerId,
    this.customerName,
  });

  final String id;
  final String businessId;
  final String providerId;
  final String providerName;
  final String? transactionRef;
  final String amountEtb;
  final DateTime transactionAt;
  final DateTime receivedAt;
  final String? customerId;
  final String? customerName;
  final String status;
  final String verificationStatus;
  final String source;
  final bool smsMatched;
  final String scanStatus;

  factory PaymentCandidate.fromJson(Map<String, dynamic> json) => PaymentCandidate(
        id: json['id'] as String,
        businessId: json['businessId'] as String? ?? '',
        providerId: json['providerId'] as String? ?? '',
        providerName: json['providerName'] as String? ?? '',
        transactionRef: json['transactionRef'] as String?,
        amountEtb: (json['amountEtb'] ?? '0').toString(),
        transactionAt: DateTime.tryParse(json['transactionAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        receivedAt: DateTime.tryParse(json['receivedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        customerId: json['customerId'] as String?,
        customerName: json['customerName'] as String?,
        status: json['status'] as String? ?? 'PENDING',
        verificationStatus: json['verificationStatus'] as String? ?? 'UNVERIFIED',
        source: json['source'] as String? ?? 'SCAN',
        smsMatched: json['smsMatched'] as bool? ?? false,
        scanStatus: json['scanStatus'] as String? ?? 'NEEDS_OWNER_REVIEW',
      );
}

/// One result of official-receipt verification: Verified / Mismatch /
/// Duplicate / Manual review, with stable machine reason codes.
class ReceiptVerification {
  const ReceiptVerification({
    required this.outcome,
    required this.reasons,
    this.reasonCode,
    this.receiptStatus = 'NOT_CHECKED',
    this.receiptHost,
    this.verifiedAt,
  });

  final String outcome;
  final String? reasonCode;
  final List<String> reasons;
  final String receiptStatus;
  final String? receiptHost;
  final DateTime? verifiedAt;

  bool get isVerified => outcome == 'VERIFIED';

  factory ReceiptVerification.fromJson(Map<String, dynamic> json) {
    final receipt = json['receipt'] is Map
        ? Map<String, dynamic>.from(json['receipt'] as Map)
        : const <String, dynamic>{};
    return ReceiptVerification(
      outcome: json['outcome'] as String? ?? 'MANUAL_REVIEW',
      reasonCode: json['reasonCode'] as String?,
      reasons: ((json['reasons'] as List<dynamic>?) ?? const [])
          .map((e) => e.toString())
          .toList(growable: false),
      receiptStatus: receipt['status'] as String? ?? 'NOT_CHECKED',
      receiptHost: receipt['host'] as String?,
      verifiedAt: DateTime.tryParse(json['verifiedAt'] as String? ?? '')?.toUtc(),
    );
  }
}

class PaymentScanResult {
  const PaymentScanResult({
    required this.payment,
    required this.scanStatus,
    required this.duplicate,
    required this.candidates,
    required this.conflicts,
    this.receiptVerification,
  });

  final PaymentItem payment;
  final String scanStatus;
  final bool duplicate;
  final List<PaymentCandidate> candidates;
  final List<String> conflicts;
  final ReceiptVerification? receiptVerification;

  factory PaymentScanResult.fromJson(Map<String, dynamic> json) => PaymentScanResult(
        payment: PaymentItem.fromJson(json['payment'] as Map<String, dynamic>),
        scanStatus: json['scanStatus'] as String? ?? 'NEEDS_OWNER_REVIEW',
        duplicate: json['duplicate'] as bool? ?? false,
        candidates: ((json['candidates'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(PaymentCandidate.fromJson)
            .toList(growable: false),
        conflicts: ((json['conflicts'] as List<dynamic>?) ?? const [])
            .map((e) => e.toString())
            .toList(growable: false),
        receiptVerification: json['receiptVerification'] is Map
            ? ReceiptVerification.fromJson(
                Map<String, dynamic>.from(json['receiptVerification'] as Map),
              )
            : null,
      );
}

class PaymentReceivingAccount {
  const PaymentReceivingAccount({
    required this.id,
    required this.businessId,
    required this.providerId,
    required this.receiverName,
    required this.accountMasked,
    required this.active,
  });

  final String id;
  final String businessId;
  final String providerId;
  final String receiverName;
  final String accountMasked;
  final bool active;

  factory PaymentReceivingAccount.fromJson(Map<String, dynamic> json) =>
      PaymentReceivingAccount(
        id: json['id'] as String,
        businessId: json['businessId'] as String? ?? '',
        providerId: json['providerId'] as String? ?? '',
        receiverName: json['receiverName'] as String? ?? '',
        accountMasked: json['accountMasked'] as String? ?? '',
        active: json['active'] as bool? ?? true,
      );
}

class PaymentScanRequest {
  const PaymentScanRequest({
    required this.captureType,
    required this.providerId,
    required this.amountEtb,
    required this.idempotencyKey,
    this.transactionAt,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    this.transactionRef,
    this.payerName,
    this.payerPhone,
    this.payerAccountMasked,
    this.receiverName,
    this.receiverAccount,
    this.receiptUrl,
    this.customerId,
    this.customerPhone,
    this.customerCode,
    this.inputSource,
    this.classification,
    this.evidenceRole,
  });

  /// CUSTOMER_PAYER_EVIDENCE | OWNER_RECEIVER_EVIDENCE
  final String? evidenceRole;

  /// QR | OCR | MANUAL
  final String captureType;
  final String providerId;
  final String? transactionRef;
  final String amountEtb;

  /// Missing/null means the user left the scan transaction time empty; the
  /// backend applies the bad-date owner-review rule.
  final DateTime? transactionAt;

  /// Addis calendar date YYYY-MM-DD when the message only has a date.
  final String? transactionDate;
  final bool transactionTimeUnknown;

  /// Official receipt link found in SMS/photo/QR. Never opened by the app;
  /// only the backend fetches allowlisted hosts.
  final String? receiptUrl;
  final String? payerName;
  final String? payerPhone;
  final String? payerAccountMasked;
  final String? receiverName;
  final String? receiverAccount;
  final String? customerId;
  final String? customerPhone;
  final String? customerCode;

  /// Optional SHARE | PASTE | PHOTO | SCREENSHOT channel label.
  final String? inputSource;

  /// Client-side payment classification when available. Only
  /// INCOMING_PAYMENT is eligible; outgoing evidence is rejected.
  final String? classification;
  final String idempotencyKey;

  Map<String, dynamic> toJson() => {
        'captureType': captureType,
        'providerId': providerId,
        'amountEtb': amountEtb,
        if (transactionAt != null)
          'transactionAt': transactionAt!.toUtc().toIso8601String(),
        if (transactionDate != null && transactionDate!.trim().isNotEmpty)
          'transactionDate': transactionDate!.trim(),
        if (transactionTimeUnknown) 'transactionTimeUnknown': true,
        if (receiptUrl != null && receiptUrl!.trim().isNotEmpty)
          'receiptUrl': receiptUrl!.trim(),
        if (inputSource != null && inputSource!.isNotEmpty)
          'inputSource': inputSource,
        if (classification != null && classification!.isNotEmpty)
          'classification': classification,
        if (evidenceRole != null && evidenceRole!.isNotEmpty)
          'evidenceRole': evidenceRole,
        'idempotencyKey': idempotencyKey,
        if (transactionRef != null && transactionRef!.trim().isNotEmpty)
          'transactionRef': transactionRef!.trim(),
        if (payerName != null && payerName!.trim().isNotEmpty)
          'payerName': payerName!.trim(),
        if (payerPhone != null && payerPhone!.trim().isNotEmpty)
          'payerPhone': payerPhone!.trim(),
        if (payerAccountMasked != null && payerAccountMasked!.trim().isNotEmpty)
          'payerAccountMasked': payerAccountMasked!.trim(),
        if (receiverName != null && receiverName!.trim().isNotEmpty)
          'receiverName': receiverName!.trim(),
        if (receiverAccount != null && receiverAccount!.trim().isNotEmpty)
          'receiverAccount': receiverAccount!.trim(),
        if (customerId != null && customerId!.isNotEmpty) 'customerId': customerId,
        if (customerPhone != null && customerPhone!.trim().isNotEmpty)
          'customerPhone': customerPhone!.trim(),
        if (customerCode != null && customerCode!.trim().isNotEmpty)
          'customerCode': customerCode!.trim().toUpperCase(),
      };
}

class PaymentIngestResult {
  const PaymentIngestResult({
    required this.payment,
    required this.duplicate,
    this.rewardCoins,
    this.rewardError,
  });

  final PaymentItem payment;
  final bool duplicate;
  final int? rewardCoins;
  final String? rewardError;

  factory PaymentIngestResult.fromJson(Map<String, dynamic> json) => PaymentIngestResult(
        payment: PaymentItem.fromJson(json['payment'] as Map<String, dynamic>),
        duplicate: json['duplicate'] as bool? ?? false,
        rewardCoins: (json['rewardCoins'] as num?)?.toInt(),
        rewardError: json['rewardError'] as String?,
      );
}

class PaymentPage {
  const PaymentPage({required this.data, this.nextCursor});

  final List<PaymentItem> data;
  final String? nextCursor;
}

class PaymentNameMatchSettings {
  const PaymentNameMatchSettings({required this.maxNameMatchAmountEtb});

  final String maxNameMatchAmountEtb;

  static const defaults = PaymentNameMatchSettings(maxNameMatchAmountEtb: '1000.00');

  factory PaymentNameMatchSettings.fromJson(Map<String, dynamic> json) =>
      PaymentNameMatchSettings(
        maxNameMatchAmountEtb: (json['maxNameMatchAmountEtb'] ?? '1000.00').toString(),
      );
}

class PaymentPayerAlias {
  const PaymentPayerAlias({
    required this.id,
    required this.businessId,
    required this.providerId,
    required this.normalizedName,
    required this.displayName,
    required this.status,
    required this.createdAt,
    required this.updatedAt,
    this.customerId,
    this.customerName,
    this.customerPhone,
    this.payerAccountMasked,
  });

  final String id;
  final String businessId;
  final String providerId;
  final String normalizedName;
  final String displayName;
  final String status; // ACTIVE | AMBIGUOUS
  final String? customerId;
  final String? customerName;
  final String? customerPhone;
  final String? payerAccountMasked;
  final DateTime createdAt;
  final DateTime updatedAt;

  bool get isAmbiguous => status == 'AMBIGUOUS';

  factory PaymentPayerAlias.fromJson(Map<String, dynamic> json) => PaymentPayerAlias(
        id: json['id'] as String,
        businessId: json['businessId'] as String? ?? '',
        providerId: json['providerId'] as String? ?? '',
        normalizedName: json['normalizedName'] as String? ?? '',
        displayName: json['displayName'] as String? ?? '',
        status: json['status'] as String? ?? 'ACTIVE',
        customerId: json['customerId'] as String?,
        customerName: json['customerName'] as String?,
        customerPhone: json['customerPhone'] as String?,
        payerAccountMasked: json['payerAccountMasked'] as String?,
        createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        updatedAt: DateTime.tryParse(json['updatedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
      );
}

class PaymentSummary {
  const PaymentSummary({
    required this.todayDetected,
    required this.todayVerified,
    required this.pendingReview,
    required this.unmatched,
    required this.todayCoinsAwarded,
    this.lastSyncedAt,
  });

  final int todayDetected;
  final int todayVerified;
  final int pendingReview;
  final int unmatched;
  final int todayCoinsAwarded;
  final DateTime? lastSyncedAt;

  static const empty = PaymentSummary(
    todayDetected: 0,
    todayVerified: 0,
    pendingReview: 0,
    unmatched: 0,
    todayCoinsAwarded: 0,
  );

  factory PaymentSummary.fromJson(Map<String, dynamic> json) => PaymentSummary(
        todayDetected: (json['todayDetected'] as num?)?.toInt() ?? 0,
        todayVerified: (json['todayVerified'] as num?)?.toInt() ?? 0,
        pendingReview: (json['pendingReview'] as num?)?.toInt() ?? 0,
        unmatched: (json['unmatched'] as num?)?.toInt() ?? 0,
        todayCoinsAwarded: (json['todayCoinsAwarded'] as num?)?.toInt() ?? 0,
        lastSyncedAt: DateTime.tryParse(json['lastSyncedAt'] as String? ?? '')?.toUtc(),
      );
}

/// Every supported payment provider is enabled by default; owners can turn
/// individual providers off in Payment settings.
const defaultPaymentProviderIds = <String>{
  'telebirr',
  'ebirr',
  'cbe',
  'awash',
  'dashen',
  'boa',
  'wegagen',
  'zemen',
  'hibret',
  'bunna',
  'berhan',
  'coop_oromia',
  'enat',
  'ahadu',
  'coopay',
  'siinqee',
  'zamzam',
};

class PaymentProcessingSettings {
  const PaymentProcessingSettings({
    this.monitoringEnabled = false,
    this.manualReviewUncertain = true,
    this.showNotificationPreview = false,
    this.enabledProviderIds = defaultPaymentProviderIds,
  });

  final bool monitoringEnabled;
  final bool manualReviewUncertain;
  final bool showNotificationPreview;
  final Set<String> enabledProviderIds;

  PaymentProcessingSettings copyWith({
    bool? monitoringEnabled,
    bool? manualReviewUncertain,
    bool? showNotificationPreview,
    Set<String>? enabledProviderIds,
  }) =>
      PaymentProcessingSettings(
        monitoringEnabled: monitoringEnabled ?? this.monitoringEnabled,
        manualReviewUncertain: manualReviewUncertain ?? this.manualReviewUncertain,
        showNotificationPreview: showNotificationPreview ?? this.showNotificationPreview,
        enabledProviderIds: enabledProviderIds ?? this.enabledProviderIds,
      );
}

/// Unknown/ambiguous SMS held in the server-side owner review queue.
class SmsReviewItem {
  const SmsReviewItem({
    required this.id,
    required this.businessId,
    required this.senderId,
    required this.rawSms,
    required this.receivedAt,
    required this.classification,
    required this.status,
    required this.createdAt,
    this.providerId,
    this.reason,
    this.matchedTemplate,
    this.parserConfidence,
    this.resolutionNote,
  });

  final String id;
  final String businessId;
  final String? providerId;
  final String senderId;
  final String rawSms;
  final DateTime receivedAt;
  final String classification;
  final String? reason;
  final String? matchedTemplate;
  final double? parserConfidence;
  final String status;
  final String? resolutionNote;
  final DateTime createdAt;

  factory SmsReviewItem.fromJson(Map<String, dynamic> json) => SmsReviewItem(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        providerId: json['providerId'] as String?,
        senderId: json['senderId'] as String? ?? '',
        rawSms: json['rawSms'] as String? ?? '',
        receivedAt: DateTime.tryParse(json['receivedAt'] as String? ?? '')?.toUtc() ??
            DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
        classification: json['classification'] as String? ?? 'UNKNOWN',
        reason: json['reason'] as String?,
        matchedTemplate: json['matchedTemplate'] as String?,
        parserConfidence: (json['parserConfidence'] as num?)?.toDouble(),
        status: json['status'] as String? ?? 'PENDING',
        resolutionNote: json['resolutionNote'] as String?,
        createdAt: DateTime.tryParse(json['createdAt'] as String? ?? '')?.toUtc() ??
            DateTime.fromMillisecondsSinceEpoch(0, isUtc: true),
      );
}

class PaymentMonitoringStatus {
  const PaymentMonitoringStatus({
    required this.permissionStatus,
    required this.monitoringEnabled,
    required this.platformSupported,
    this.lastDetectionAt,
    this.lastSyncAt,
    this.lastError,
    this.batteryStatus = 'unknown',
    this.nativeLastSmsAt,
  });

  final String permissionStatus; // granted | denied | permanentlyDenied | unknown
  final bool monitoringEnabled;
  final bool platformSupported;
  final DateTime? lastDetectionAt;
  final DateTime? lastSyncAt;
  final String? lastError;
  final String batteryStatus; // ignoring | optimized | unknown | unsupported
  /// Timestamp of the last SMS received by the Android receiver (any sender),
  /// for diagnosing whether SMS actually reaches the phone.
  final DateTime? nativeLastSmsAt;

  bool get hasPermission => permissionStatus == 'granted';
  bool get permissionPermanentlyDenied => permissionStatus == 'permanentlyDenied';
  bool get batteryOptimized => batteryStatus == 'optimized';
}
