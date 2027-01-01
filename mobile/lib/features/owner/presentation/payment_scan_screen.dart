import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/utils/idempotency.dart';
import '../../../core/utils/phone.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../staff/application/staff_controllers.dart';
import '../../staff/data/staff_repository.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/scan_prefill_controller.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';
import '../domain/payment_scan.dart';
import '../domain/payment_shared_input.dart';
import '../domain/reference_ambiguity.dart';
import 'payment_scan_labels.dart';
import 'widgets/owner_widgets.dart';

/// Scan Payment capture + reconciliation screen shared by owner and staff.
///
/// The shared screen submits untrusted receipt values only; the backend decides
/// whether a trusted SMS, official provider verification or owner approval
/// awards coins. Staff never see owner-only actions or the owner inbox.
class PaymentScanScreen extends ConsumerStatefulWidget {
  const PaymentScanScreen({super.key, required this.isOwner});

  final bool isOwner;

  @override
  ConsumerState<PaymentScanScreen> createState() => _PaymentScanScreenState();
}

class _PaymentScanScreenState extends ConsumerState<PaymentScanScreen> {
  final _refCtrl = TextEditingController();
  final _amountCtrl = TextEditingController();
  final _payerNameCtrl = TextEditingController();
  final _payerPhoneCtrl = TextEditingController();
  final _payerAccountCtrl = TextEditingController();
  final _receiverNameCtrl = TextEditingController();
  final _receiverAccountCtrl = TextEditingController();
  final _staffCustomerCtrl = TextEditingController();
  final _imagePicker = ImagePicker();

  TextRecognizer? _recognizer;
  String _providerId = 'telebirr';
  String _captureType = 'MANUAL';
  DateTime? _transactionAt;
  String? _transactionDate;
  bool _transactionTimeUnknown = false;
  String? _inputSource;
  String? _receiptUrl;
  String? _classification;
  String? _pendingImagePath;
  bool _prefilledFromShared = false;

  /// Exact reference value the user explicitly confirmed when OCR reports a
  /// possible O/0 ambiguity. Never populated by automatic correction.
  String? _confirmedReferenceValue;

  String? _customerId;
  String? _customerLabel;

  bool _submitting = false;
  PaymentScanResult? _result;
  String? _formError;

  String? _lastSignature;
  String? _idempotencyKey;

  List<PaymentItem> _recent = const [];
  bool _loadingRecent = true;
  bool _recentFailed = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _loadRecent();
      _consumePendingRequest();
    });
  }

  void _consumePendingRequest() {
    if (!mounted) return;
    final request = ref.read(pendingScanRequestProvider.notifier).take();
    if (request != null) _applyPendingRequest(request);
  }

  Future<void> _applyPendingRequest(PendingScanRequest request) async {
    if (!mounted) {
      if (request.imagePath != null) {
        try {
          final file = File(request.imagePath!);
          if (file.existsSync()) file.deleteSync();
        } catch (_) {}
      }
      return;
    }
    if (request.kind == 'image') {
      final path = request.imagePath;
      if (path == null || path.isEmpty) {
        ownerSnack(context, AppLocalizations.of(context).shareImageInvalid, error: true);
        return;
      }
      await _runOcrFile(path, inputSource: request.source.isNotEmpty ? request.source : 'SHARE');
      return;
    }
    if (request.kind == 'text') {
      _applySharedText(request.text ?? '', source: request.source.isNotEmpty ? request.source : 'SHARE');
    }
  }

  @override
  void dispose() {
    _refCtrl.dispose();
    _amountCtrl.dispose();
    _payerNameCtrl.dispose();
    _payerPhoneCtrl.dispose();
    _payerAccountCtrl.dispose();
    _receiverNameCtrl.dispose();
    _receiverAccountCtrl.dispose();
    _staffCustomerCtrl.dispose();
    _recognizer?.close();
    final pending = _pendingImagePath;
    if (pending != null) {
      try {
        final file = File(pending);
        if (file.existsSync()) file.deleteSync();
      } catch (_) {
        // Best-effort cleanup of the temporary image file.
      }
    }
    super.dispose();
  }

  void _discardPendingImage() {
    final path = _pendingImagePath;
    _pendingImagePath = null;
    if (path == null) return;
    try {
      final file = File(path);
      if (file.existsSync()) file.deleteSync();
    } catch (_) {
      // Best-effort cleanup of the temporary image file.
    }
  }

  String? _businessId() => widget.isOwner
      ? ref.read(activeOwnerBusinessIdProvider)
      : ref.read(staffShiftControllerProvider).value?.business.id;

  Future<void> _loadRecent() async {
    final businessId = _businessId();
    if (businessId == null) {
      if (mounted) {
        setState(() {
          _loadingRecent = false;
          _recentFailed = false;
        });
      }
      return;
    }
    try {
      final list = widget.isOwner
          ? await ref.read(ownerApiProvider).scanPayments(businessId)
          : await ref.read(staffRepositoryProvider).scanPayments(businessId);
      if (!mounted) return;
      setState(() {
        _recent = list;
        _loadingRecent = false;
        _recentFailed = false;
      });
    } on ApiException {
      if (!mounted) return;
      setState(() {
        _loadingRecent = false;
        _recentFailed = true;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loadingRecent = false;
        _recentFailed = true;
      });
    }
  }

  Future<void> _scanQrCode() async {
    final raw = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.black,
      builder: (sheetContext) => SizedBox(
        height: MediaQuery.of(sheetContext).size.height * 0.78,
        child: _QrScannerSheet(title: AppLocalizations.of(context).scanCaptureQr),
      ),
    );
    if (raw == null || !mounted) return;
    _applyQrPayload(raw);
  }

  Future<void> _pasteQrLink() async {
    final l10n = AppLocalizations.of(context);
    final text = await ownerPromptText(
      context,
      title: l10n.scanPasteQrTitle,
      label: l10n.scanPasteQrHint,
      maxLines: 3,
    );
    if (text == null || !mounted) return;
    _applyQrPayload(text);
  }

  void _applyQrPayload(String raw) {
    final l10n = AppLocalizations.of(context);
    final parsed = PaymentQrParser.parse(raw);
    if (!parsed.hasResult) {
      ownerSnack(context, l10n.scanQrNoReference, error: true);
      return;
    }
    _discardPendingImage();
    setState(() {
      _captureType = 'QR';
      _inputSource = null;
      _classification = null;
      _prefilledFromShared = false;
      _receiptUrl = parsed.receiptLink;
      if (parsed.reference != null) _refCtrl.text = parsed.reference!;
      _confirmedReferenceValue = null;
      _formError = null;
    });
    ownerSnack(
      context,
      parsed.reference != null
          ? l10n.scanQrFound(parsed.reference!)
          : l10n.scanQrLinkFound,
    );
  }

  Future<void> _pickReceiptImage() async {
    final l10n = AppLocalizations.of(context);
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(l10n.scanTakePhoto),
              onTap: () => Navigator.of(sheetContext).pop(ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(l10n.scanChooseGallery),
              onTap: () => Navigator.of(sheetContext).pop(ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;
    await _runOcr(source);
  }

  Future<void> _runOcr(ImageSource source) async {
    final l10n = AppLocalizations.of(context);
    try {
      final picked = await _imagePicker.pickImage(
        source: source,
        maxWidth: 2000,
        imageQuality: 85,
      );
      if (picked == null) return;
      await _runOcrFile(
        picked.path,
        inputSource: source == ImageSource.camera ? 'PHOTO' : 'SCREENSHOT',
      );
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.scanOcrFailed, error: true);
    }
  }

  Future<String?> _readQrFromImage(String path) async {
    final controller = MobileScannerController();
    try {
      final capture = await controller.analyzeImage(path);
      for (final barcode in capture?.barcodes ?? const <Barcode>[]) {
        final raw = barcode.rawValue;
        if (raw != null && raw.trim().isNotEmpty) return raw;
      }
    } catch (_) {
      // No readable QR in the image; OCR fields are still used.
    } finally {
      try {
        await controller.dispose();
      } catch (_) {}
    }
    return null;
  }

  Future<void> _runOcrFile(String path, {String? inputSource}) async {
    final l10n = AppLocalizations.of(context);
    _discardPendingImage();
    try {
      final recognizer = _recognizer ??= TextRecognizer(
        script: TextRecognitionScript.latin,
      );
      final recognized = await recognizer.processImage(InputImage.fromFilePath(path));
      if (!mounted) return;
      final draft = PaymentReceiptOcrParser.parse(recognized.text);
      if (draft.classification == 'PAYMENT_FAILED' ||
          draft.classification == 'PAYMENT_REVERSAL' ||
          draft.classification == 'OTP_ONLY') {
        // Failed, reversed or OTP-only messages are not successful payments
        // and never enter the verification workflow.
        try {
          final file = File(path);
          if (file.existsSync()) file.deleteSync();
        } catch (_) {}
        if (mounted) {
          final message = draft.classification == 'PAYMENT_REVERSAL'
              ? l10n.shareParserPaymentReversed
              : draft.classification == 'OTP_ONLY'
                  ? l10n.shareParserNotPayment
                  : l10n.shareParserPaymentFailed;
          ownerSnack(context, message, error: true);
        }
        return;
      }
      final qrRaw = await _readQrFromImage(path);
      if (!mounted) return;
      _applyOcrDraft(draft, inputSource: inputSource, imagePath: path);
      if (qrRaw != null) {
        final qr = PaymentQrParser.parse(qrRaw);
        if (qr.hasResult) {
          setState(() {
            if (qr.reference != null) {
              _refCtrl.text = qr.reference!;
              _confirmedReferenceValue = null;
            }
            if (qr.receiptLink != null) _receiptUrl = qr.receiptLink;
          });
        }
      }
      ownerSnack(
        context,
        draft.isOutgoingOrDebit
            ? l10n.scanCustomerPayerEvidenceDetected
            : l10n.scanOcrSuccess,
      );
    } catch (_) {
      // Keep the image so the server OCR can still read it and return
      // Manual review; the user can fill any missing fields.
      if (mounted) {
        setState(() {
          _pendingImagePath = path;
          _captureType = 'OCR';
          _inputSource = inputSource;
          _formError = null;
        });
        ownerSnack(context, l10n.scanOcrFailed, error: true);
      } else {
        try {
          final file = File(path);
          if (file.existsSync()) file.deleteSync();
        } catch (_) {}
      }
    }
  }

  void _applyOcrDraft(
    ReceiptOcrDraft draft, {
    String? inputSource,
    String? imagePath,
  }) {
    final registry = ref.read(paymentProviderRegistryProvider);
    setState(() {
      _captureType = 'OCR';
      _inputSource = inputSource;
      _pendingImagePath = imagePath;
      _prefilledFromShared = inputSource == 'SHARE';
      _formError = null;
      _refCtrl.text = draft.transactionRef ?? '';
      _confirmedReferenceValue = null;
      _amountCtrl.text = draft.amountEtb ?? '';
      _payerNameCtrl.text = draft.payerName ?? '';
      _payerPhoneCtrl.text = draft.payerPhone ?? '';
      _payerAccountCtrl.text = draft.payerAccountMasked ?? '';
      // Receiver fields come only from content actually found in the image;
      // never from the business's configured receiving accounts.
      _receiverNameCtrl.text = draft.receiverName ?? '';
      _receiverAccountCtrl.text = draft.receiverAccountMasked ?? '';
      _receiptUrl = draft.receiptUrl;
      _classification = draft.classification;
      // Change A: never default to "now"; missing date stays empty for the
      // backend bad-date owner-review rule.
      _transactionAt = draft.transactionAt?.toUtc();
      _transactionDate = draft.transactionDate;
      _transactionTimeUnknown = draft.transactionTimeUnknown;
      if (draft.providerId != null && registry.parserById(draft.providerId!) != null) {
        _providerId = draft.providerId!;
      }
    });
  }

  Future<void> _pickDateTime() async {
    const addisOffset = Duration(hours: 3);
    final selected = _transactionAt ?? DateTime.now().toUtc();
    final addis = selected.toUtc().add(addisOffset);
    final nowAddis = DateTime.now().toUtc().add(addisOffset);
    final date = await showDatePicker(
      context: context,
      initialDate: addis,
      firstDate: DateTime(2020),
      lastDate: nowAddis.add(const Duration(days: 1)),
    );
    if (date == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: addis.hour, minute: addis.minute),
    );
    if (time == null || !mounted) return;
    final pickedAddis = DateTime.utc(
      date.year,
      date.month,
      date.day,
      time.hour,
      time.minute,
    );
    setState(() {
      _transactionAt = pickedAddis.subtract(addisOffset);
      _transactionDate = null;
      _transactionTimeUnknown = false;
    });
  }

  Future<void> _pasteSms() async {
    final l10n = AppLocalizations.of(context);
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    if (!mounted) return;
    final text = data?.text?.trim() ?? '';
    if (text.isEmpty) {
      ownerSnack(context, l10n.sharePasteEmpty, error: true);
      return;
    }
    if (text.length > maxSharedPaymentTextLength) {
      ownerSnack(context, l10n.shareTextTooLong, error: true);
      return;
    }
    _applySharedText(text, source: 'PASTE');
  }

  void _applySharedText(String rawText, {required String source}) {
    final l10n = AppLocalizations.of(context);
    if (rawText.length > maxSharedPaymentTextLength) {
      ownerSnack(context, l10n.shareTextTooLong, error: true);
      return;
    }
    final registry = ref.read(paymentProviderRegistryProvider);
    final result = SharedTextPaymentParser.parse(rawText, registry);
    switch (result.status) {
      case SharedTextParseStatus.parsed:
        final prefill = result.prefill!;
        _resetForm();
        setState(() {
          _prefillFromParsed(prefill, source);
        });
        ownerSnack(context, l10n.scanPrefillReviewHint);
        return;
      case SharedTextParseStatus.outgoingPayerMessage:
        // Customer-side outgoing payer messages are valid payer evidence. They
        // can prefill the form but never verify or reward without trusted
        // owner incoming SMS confirmation.
        _discardPendingImage();
        _applyOcrDraft(
          PaymentReceiptOcrParser.parse(rawText),
          inputSource: source,
        );
        ownerSnack(context, l10n.scanCustomerPayerEvidenceDetected);
        return;
      case SharedTextParseStatus.blocked:
        _showSharedResultDialog(
          title: l10n.shareBlockedTitle,
          message: _sharedBlockedText(l10n, result.reason),
        );
        return;
      case SharedTextParseStatus.unrecognized:
        _showUnrecognizedDialog(l10n, result.reason, source);
        return;
    }
  }

  void _prefillFromParsed(SharedPaymentPrefill prefill, String source) {
    final registry = ref.read(paymentProviderRegistryProvider);
    _captureType = 'MANUAL';
    _inputSource = source;
    _pendingImagePath = null;
    _prefilledFromShared = true;
    _formError = null;
    _transactionAt = prefill.transactionAt?.toUtc();
    _transactionDate = prefill.transactionDate;
    _transactionTimeUnknown = prefill.transactionTimeUnknown;
    _classification = 'INCOMING_PAYMENT';
    _refCtrl.text = prefill.transactionRef ?? '';
    _confirmedReferenceValue = null;
    _amountCtrl.text = prefill.amountEtb ?? '';
    _payerNameCtrl.text = prefill.payerName ?? '';
    _payerPhoneCtrl.text = prefill.payerPhone ?? '';
    _payerAccountCtrl.text = prefill.payerAccountMasked ?? '';
    // Receiver fields and receipt link come only from content actually found
    // in the message; never from business configuration.
    _receiverNameCtrl.text = prefill.receiverName ?? '';
    _receiverAccountCtrl.text = prefill.receiverAccountMasked ?? '';
    _receiptUrl = prefill.receiptUrl;
    if (registry.parserById(prefill.providerId) != null) {
      _providerId = prefill.providerId;
    }
  }

  String _sharedBlockedText(AppLocalizations l10n, String? reason) => switch (reason) {
        'PAYMENT_FAILED' => l10n.shareParserPaymentFailed,
        'PAYMENT_REVERSED' => l10n.shareParserPaymentReversed,
        'NOT_A_PAYMENT' => l10n.shareParserNotPayment,
        'PROVIDER_DISABLED' => l10n.shareParserProviderDisabled,
        _ => l10n.shareParserBlockedGeneric,
      };

  String _sharedUnrecognizedReason(AppLocalizations l10n, String? reason) =>
      switch (reason) {
        'UNKNOWN_PROVIDER' || 'UNKNOWN_SENDER' => l10n.shareReasonUnknownProvider,
        'AMBIGUOUS_PROVIDER' => l10n.shareReasonAmbiguousProvider,
        'NO_AMOUNT' => l10n.shareReasonNoAmount,
        'NO_CREDIT_INDICATOR' => l10n.shareReasonNotCredit,
        'EMPTY_MESSAGE' => l10n.shareReasonEmpty,
        _ => l10n.shareParserUnrecognized,
      };

  Future<void> _showSharedResultDialog({
    required String title,
    required String message,
  }) async {
    if (!mounted) return;
    final l10n = AppLocalizations.of(context);
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: Text(l10n.commonClose),
          ),
        ],
      ),
    );
  }

  Future<void> _showUnrecognizedDialog(
    AppLocalizations l10n,
    String? reason,
    String source,
  ) async {
    if (!mounted) return;
    final manual = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.shareParserUnrecognized),
        content: Text(_sharedUnrecognizedReason(l10n, reason)),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.shareParserManualEntry),
          ),
        ],
      ),
    );
    if (manual != true || !mounted) return;
    _resetForm();
    setState(() {
      _captureType = 'MANUAL';
      _inputSource = source;
      _prefilledFromShared = true;
      _transactionAt = null;
    });
  }

  Future<OwnerCustomer?> _pickOwnerCustomer(String businessId) async {
    final l10n = AppLocalizations.of(context);
    final search = TextEditingController();
    final selected = await showModalBottomSheet<OwnerCustomer>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => StatefulBuilder(
        builder: (sheetContext, setSheetState) {
          Future<List<OwnerCustomer>>? future;
          future ??= ref
              .read(ownerApiProvider)
              .customers(businessId, limit: 50, search: search.text.trim())
              .then((page) => page.data);
          return SizedBox(
            height: MediaQuery.of(sheetContext).size.height * 0.72,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l10n.ownerSelectCustomer,
                    style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: search,
                    decoration: InputDecoration(
                      hintText: l10n.ownerSearchCustomers,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                    ),
                    onChanged: (_) => setSheetState(() => future = null),
                  ),
                  const SizedBox(height: 10),
                  Expanded(
                    child: FutureBuilder<List<OwnerCustomer>>(
                      future: future,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState == ConnectionState.waiting) {
                          return const Center(child: CircularProgressIndicator());
                        }
                        if (snapshot.hasError) {
                          return Center(child: Text(l10n.errorUnexpected));
                        }
                        final customers = snapshot.data ?? const [];
                        if (customers.isEmpty) {
                          return OwnerEmptyState(
                            icon: Icons.people_outline_rounded,
                            title: l10n.ownerNoCustomersFound,
                          );
                        }
                        return ListView.separated(
                          itemCount: customers.length,
                          separatorBuilder: (_, _) => const Divider(height: 1),
                          itemBuilder: (_, index) {
                            final customer = customers[index];
                            return ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(customer.displayName),
                              subtitle: Text(
                                '${OwnerFormat.phone(customer.phone)} - ${OwnerFormat.coins(customer.balance)}',
                              ),
                              trailing: customer.customerCode == null
                                  ? null
                                  : Text(customer.customerCode!),
                              onTap: () => Navigator.of(sheetContext).pop(customer),
                            );
                          },
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
    search.dispose();
    return selected;
  }

  String _apiErrorText(AppLocalizations l10n, ApiException error) {
    if (error.isNetworkError) return l10n.commonOffline;
    return switch (error.code) {
      'INVALID_PAYMENT_AMOUNT' => l10n.scanAmountInvalid,
      'INVALID_TRANSACTION_REFERENCE' => l10n.scanRefInvalid,
      'INVALID_PHONE' => l10n.phoneInvalid,
      'CUSTOMER_NOT_FOUND' || 'CUSTOMER_NOT_IN_BUSINESS' => l10n.scanCustomerNotFound,
      'UNSUPPORTED_PAYMENT_PROVIDER' => l10n.scanProviderInvalid,
      'PAYMENT_NOT_CREDIT' || 'SMS_NOT_INCOMING_PAYMENT' => l10n.scanDebitBlocked,
      _ => l10n.errorUnexpected,
    };
  }

  PaymentScanRequest _buildRequest(String idempotencyKey, {
    required String amount,
    required String? reference,
    required String? payerPhone,
    required String? customerPhone,
    required String? customerCode,
  }) {
    String? clean(TextEditingController controller) {
      final value = controller.text.trim();
      return value.isEmpty ? null : value;
    }

    String? evidenceRole;
    if (_classification == 'OUTGOING_PAYMENT') {
      evidenceRole = 'CUSTOMER_PAYER_EVIDENCE';
    } else if (_classification == 'INCOMING_PAYMENT') {
      evidenceRole = 'OWNER_RECEIVER_EVIDENCE';
    } else if ((_captureType == 'OCR' || _pendingImagePath != null) &&
        (_classification == null || _classification == 'UNKNOWN')) {
      // Blurry/unreadable photo evidence is held for manual review as
      // customer payer evidence, never classified as outgoing or rejected.
      evidenceRole = 'CUSTOMER_PAYER_EVIDENCE';
    }
    return PaymentScanRequest(
      captureType: _captureType,
      providerId: _providerId,
      amountEtb: amount,
      classification: _classification,
      evidenceRole: evidenceRole,
      transactionAt: _transactionAt,
      transactionDate: _transactionDate,
      transactionTimeUnknown: _transactionTimeUnknown,
      inputSource: _inputSource,
      receiptUrl: (_receiptUrl?.trim().isNotEmpty ?? false) ? _receiptUrl!.trim() : null,
      idempotencyKey: idempotencyKey,
      transactionRef: reference,
      payerName: clean(_payerNameCtrl),
      payerPhone: payerPhone,
      payerAccountMasked: clean(_payerAccountCtrl)?.replaceAll('X', '*'),
      receiverName: clean(_receiverNameCtrl),
      receiverAccount: clean(_receiverAccountCtrl)?.replaceAll('X', '*'),
      customerId: widget.isOwner ? _customerId : null,
      customerPhone: widget.isOwner ? null : customerPhone,
      customerCode: widget.isOwner ? null : customerCode,
    );
  }

  ReferenceAmbiguity? _currentReferenceAmbiguity() =>
      analyzeReferenceAmbiguity(_refCtrl.text, providerId: _providerId);

  bool get _needsReferenceConfirmation {
    final ambiguity = _currentReferenceAmbiguity();
    return ambiguity != null && _confirmedReferenceValue != ambiguity.raw;
  }

  Future<bool> _confirmAmbiguousReferenceIfNeeded() async {
    final ambiguity = _currentReferenceAmbiguity();
    if (ambiguity == null) return true;
    if (_confirmedReferenceValue == ambiguity.raw) return true;
    final l10n = AppLocalizations.of(context);
    final choice = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.scanRefConfirmTitle),
        content: Text(l10n.scanRefAmbiguousBody(ambiguity.raw, ambiguity.suggestion)),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: Text(l10n.commonCancel),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(ambiguity.raw),
            child: Text(l10n.scanRefKeepAsRead),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(ambiguity.suggestion),
            child: Text(l10n.scanRefUseSuggested),
          ),
        ],
      ),
    );
    if (choice == null || !mounted) return false;
    setState(() {
      _refCtrl.text = choice;
      _confirmedReferenceValue = choice;
    });
    return true;
  }

  ({bool valid, String? reference}) _parseReferenceField(AppLocalizations l10n) {
    final refText = _refCtrl.text.trim();
    if (refText.isEmpty) return (valid: true, reference: null);
    final reference = normalizeScanReference(refText);
    if (reference == null) {
      setState(() => _formError = l10n.scanRefInvalid);
      return (valid: false, reference: null);
    }
    return (valid: true, reference: reference);
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    final businessId = _businessId();
    if (businessId == null || _submitting) return;
    final online = widget.isOwner
        ? (ref.read(ownerOnlineProvider).value ?? true)
        : (ref.read(onlineProvider).value ?? true);
    if (!online) {
      setState(() => _formError = l10n.scanOnlineOnlyBody);
      return;
    }

    final registry = ref.read(paymentProviderRegistryProvider);
    if (registry.parserById(_providerId) == null) {
      setState(() => _formError = l10n.scanProviderInvalid);
      return;
    }

    var referenceResult = _parseReferenceField(l10n);
    if (!referenceResult.valid) return;
    if (referenceResult.reference != null && _needsReferenceConfirmation) {
      final confirmed = await _confirmAmbiguousReferenceIfNeeded();
      if (!confirmed || !mounted) return;
      referenceResult = _parseReferenceField(l10n);
      if (!referenceResult.valid) return;
    }
    final reference = referenceResult.reference;

    final amountText = _amountCtrl.text.trim();
    final whole = amountText.split('.').first.replaceFirst(RegExp(r'^0+'), '');
    if (!paymentAmountPattern.hasMatch(amountText) || (whole.isEmpty ? '0' : whole) == '0') {
      setState(() => _formError = l10n.scanAmountInvalid);
      return;
    }

    String? payerPhone;
    final payerPhoneRaw = _payerPhoneCtrl.text.trim();
    if (payerPhoneRaw.isNotEmpty) {
      payerPhone = PaymentReceiptOcrParser.normalizePhoneIfValid(payerPhoneRaw);
      if (payerPhone == null) {
        setState(() => _formError = l10n.phoneInvalid);
        return;
      }
    }

    String? customerPhone;
    String? customerCode;
    if (!widget.isOwner) {
      final raw = _staffCustomerCtrl.text.trim();
      if (raw.isNotEmpty) {
        final code = normalizeCustomerCode(raw);
        if (customerCodePattern.hasMatch(code)) {
          customerCode = code;
        } else {
          final normalized = normalizePhone(raw);
          if (!RegExp(r'^\+251[79]\d{8}$').hasMatch(normalized)) {
            setState(() => _formError = l10n.scanCustomerInvalid);
            return;
          }
          customerPhone = normalized;
        }
      }
    }

    final signatureMap = _buildRequest(
      'signature',
      amount: amountText,
      reference: reference,
      payerPhone: payerPhone,
      customerPhone: customerPhone,
      customerCode: customerCode,
    ).toJson();
    signatureMap.remove('idempotencyKey');
    final signature = jsonEncode(signatureMap);
    if (_idempotencyKey == null || _lastSignature != signature) {
      _idempotencyKey = 'scan-${newIdempotencyKey()}';
      _lastSignature = signature;
    }
    final request = _buildRequest(
      _idempotencyKey!,
      amount: amountText,
      reference: reference,
      payerPhone: payerPhone,
      customerPhone: customerPhone,
      customerCode: customerCode,
    );

    setState(() {
      _submitting = true;
      _formError = null;
    });
    try {
      final imagePath = _pendingImagePath;
      final result = widget.isOwner
          ? await ref.read(ownerApiProvider).verifyPaymentReceipt(
                businessId,
                request,
                imagePath: imagePath,
              )
          : await ref.read(staffRepositoryProvider).verifyPaymentReceipt(
                businessId,
                request,
                imagePath: imagePath,
              );
      if (!mounted) return;
      _discardPendingImage();
      setState(() {
        _submitting = false;
        _result = result;
      });
      if (widget.isOwner) {
        ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      }
      await _loadRecent();
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _formError = _apiErrorText(l10n, error);
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _formError = l10n.errorUnexpected;
      });
    }
  }

  Future<void> _linkCandidate(PaymentCandidate candidate) async {
    final l10n = AppLocalizations.of(context);
    final businessId = _businessId();
    final result = _result;
    if (businessId == null || result == null || !widget.isOwner) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.scanLinkConfirmTitle,
      message: l10n.scanLinkConfirmBody,
      confirmLabel: l10n.scanLinkCandidate,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    setState(() => _submitting = true);
    try {
      final linked = await ref.read(ownerApiProvider).linkPaymentCandidate(
            businessId,
            result.payment.id,
            targetPaymentId: candidate.id,
          );
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _result = PaymentScanResult(
          payment: linked,
          scanStatus: linked.isRewarded ? 'REWARDED' : 'NEEDS_OWNER_REVIEW',
          duplicate: true,
          candidates: const [],
          conflicts: const [],
        );
      });
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ownerSnack(context, l10n.scanLinked);
      await _loadRecent();
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _formError = _apiErrorText(l10n, error);
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _formError = l10n.errorUnexpected;
      });
    }
  }

  void _resetForm() {
    _discardPendingImage();
    setState(() {
      _result = null;
      _formError = null;
      _captureType = 'MANUAL';
      _transactionAt = null;
      _transactionDate = null;
      _transactionTimeUnknown = false;
      _inputSource = null;
      _receiptUrl = null;
      _classification = null;
      _pendingImagePath = null;
      _prefilledFromShared = false;
      _confirmedReferenceValue = null;
      _customerId = null;
      _customerLabel = null;
      _idempotencyKey = null;
      _lastSignature = null;
      _refCtrl.clear();
      _amountCtrl.clear();
      _payerNameCtrl.clear();
      _payerPhoneCtrl.clear();
      _payerAccountCtrl.clear();
      _receiverNameCtrl.clear();
      _receiverAccountCtrl.clear();
      _staffCustomerCtrl.clear();
    });
  }

  Future<void> _openStaffDetail(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = _businessId();
    if (businessId == null) return;
    PaymentItem detail = item;
    try {
      detail = await ref.read(staffRepositoryProvider).scanPaymentDetail(businessId, item.id);
    } catch (_) {
      // Fall back to the list snapshot if refresh fails.
    }
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.scanResultTitle,
                style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  OwnerBadge(
                    scanStatusLabel(l10n, detail.scanStatus),
                    color: scanStatusColor(detail.scanStatus),
                  ),
                  const Spacer(),
                  Text(
                    OwnerFormat.etb(detail.amountEtb),
                    style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              _InfoRow(label: l10n.ownerPaymentProvider, value: detail.providerName),
              _InfoRow(
                label: l10n.ownerTransactionRef,
                value: detail.transactionRef ?? l10n.scanNoReference,
              ),
              _InfoRow(
                label: l10n.scanTimeLabel,
                value: OwnerFormat.dateTime(detail.transactionAt),
              ),
              if (detail.receiverName != null)
                _InfoRow(label: l10n.scanReceiverName, value: detail.receiverName!),
              if (detail.receiverAccountMasked != null)
                _InfoRow(
                  label: l10n.scanReceiverAccount,
                  value: detail.receiverAccountMasked!,
                ),
              _InfoRow(
                label: l10n.scanSmsMatched,
                value: detail.smsMatched ? l10n.scanNotMatchedYes : l10n.scanNotMatchedNo,
              ),
              if (detail.failureReason != null) ...[
                const SizedBox(height: 8),
                Text(
                  scanConflictLabel(l10n, detail.failureReason!),
                  style: Theme.of(sheetContext).textTheme.bodySmall?.copyWith(
                        color: AppPalette.warning,
                        fontWeight: FontWeight.w700,
                      ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<PendingScanRequest?>(pendingScanRequestProvider, (_, next) {
      if (next != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) => _consumePendingRequest());
      }
    });
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final referenceAmbiguity = _currentReferenceAmbiguity();
    final pendingReferenceAmbiguity = referenceAmbiguity != null &&
            _confirmedReferenceValue != referenceAmbiguity.raw
        ? referenceAmbiguity
        : null;
    final ownerBusiness = ref.watch(activeOwnerBusinessProvider);
    final ownerBusinessId = ownerBusiness?.id;
    final shift = ref.watch(staffShiftControllerProvider);
    final businessId =
        widget.isOwner ? ownerBusinessId : shift.value?.business.id;
    final businessName = widget.isOwner
        ? ownerBusiness?.name
        : shift.value?.business.name;
    final online = widget.isOwner
        ? (ref.watch(ownerOnlineProvider).value ?? true)
        : (ref.watch(onlineProvider).value ?? true);
    final registry = ref.watch(paymentProviderRegistryProvider);
    final providers = registry.providers;
    if (providers.isNotEmpty && registry.parserById(_providerId) == null) {
      _providerId = providers.first.id;
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.scanPaymentTitle),
        actions: [
          IconButton(
            tooltip: l10n.scanNewScan,
            onPressed: _submitting ? null : _resetForm,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: businessId == null
          ? OwnerEmptyState(
              icon: Icons.storefront_outlined,
              title: l10n.ownerNoBusiness,
              body: l10n.ownerNoBusinessBody,
            )
          : RefreshIndicator(
              onRefresh: _loadRecent,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
                children: [
                  if (!online) ...[
                    OwnerCard(
                      color: AppPalette.warning.withValues(alpha: 0.08),
                      borderColor: AppPalette.warning.withValues(alpha: 0.35),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.wifi_off_rounded,
                              color: AppPalette.warning, size: 20),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  l10n.scanOnlineOnlyTitle,
                                  style: theme.textTheme.titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w800),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  l10n.scanOnlineOnlyBody,
                                  style: theme.textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (businessName != null) ...[
                    OwnerCard(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      child: Row(
                        children: [
                          const Icon(Icons.storefront_outlined, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '${l10n.scanBusinessLabel}: $businessName',
                              style: theme.textTheme.titleSmall
                                  ?.copyWith(fontWeight: FontWeight.w800),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),
                  ],
                  if (_prefilledFromShared) ...[
                    OwnerCard(
                      color: AppPalette.warning.withValues(alpha: 0.08),
                      borderColor: AppPalette.warning.withValues(alpha: 0.35),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.info_outline_rounded,
                              color: AppPalette.warning, size: 20),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  l10n.scanSharedSourceBanner,
                                  style: theme.textTheme.bodySmall
                                      ?.copyWith(fontWeight: FontWeight.w800),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  l10n.shareUntrustedBanner,
                                  style: theme.textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),
                  ],
                  Text(
                    l10n.scanPaymentSubtitle,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                    ),
                  ),
                  const SizedBox(height: 12),
                  OwnerCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: FilledButton.icon(
                                onPressed: _submitting ? null : _scanQrCode,
                                icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                                label: Text(l10n.scanCaptureQr),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: FilledButton.tonalIcon(
                                onPressed: _submitting ? null : _pickReceiptImage,
                                icon: const Icon(Icons.document_scanner_outlined, size: 18),
                                label: Text(l10n.scanCaptureOcr),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        OutlinedButton.icon(
                          onPressed: _submitting ? null : _pasteSms,
                          icon: const Icon(Icons.sms_outlined, size: 18),
                          label: Text(l10n.pasteSmsButton),
                        ),
                        const SizedBox(height: 8),
                        OutlinedButton.icon(
                          onPressed: _submitting ? null : _pasteQrLink,
                          icon: const Icon(Icons.link_rounded, size: 18),
                          label: Text(l10n.scanPasteQr),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  OwnerSectionTitle(l10n.scanFormTitle),
                  OwnerCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        DropdownButtonFormField<String>(
                          initialValue: registry.parserById(_providerId) == null
                              ? null
                              : _providerId,
                          decoration: InputDecoration(labelText: l10n.scanProviderLabel),
                          items: providers
                              .map((provider) => DropdownMenuItem(
                                    value: provider.id,
                                    child: Text(provider.name),
                                  ))
                              .toList(growable: false),
                          onChanged: _submitting
                              ? null
                              : (value) {
                                  if (value != null) {
                                    setState(() {
                                      _providerId = value;
                                      _confirmedReferenceValue = null;
                                    });
                                  }
                                },
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _refCtrl,
                          enabled: !_submitting,
                          textCapitalization: TextCapitalization.characters,
                          onChanged: (_) {
                            setState(() {
                              if (_confirmedReferenceValue != null &&
                                  _confirmedReferenceValue !=
                                      _refCtrl.text.trim().toUpperCase()) {
                                _confirmedReferenceValue = null;
                              }
                            });
                          },
                          decoration: InputDecoration(
                            labelText: l10n.scanRefLabel,
                            hintText: l10n.scanRefHint,
                          ),
                        ),
                        if (pendingReferenceAmbiguity != null) ...[
                          const SizedBox(height: 6),
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: AppPalette.warning.withValues(alpha: 0.10),
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(
                                color: AppPalette.warning.withValues(alpha: 0.4),
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Icon(
                                      Icons.warning_amber_rounded,
                                      size: 18,
                                      color: AppPalette.warning,
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        l10n.scanRefAmbiguousBody(
                                          pendingReferenceAmbiguity.raw,
                                          pendingReferenceAmbiguity.suggestion,
                                        ),
                                        style: theme.textTheme.bodySmall,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 4,
                                  children: [
                                    TextButton(
                                      onPressed: _submitting
                                          ? null
                                          : () => setState(() {
                                                _confirmedReferenceValue =
                                                    pendingReferenceAmbiguity.raw;
                                              }),
                                      child: Text(l10n.scanRefKeepAsRead),
                                    ),
                                    FilledButton.tonal(
                                      onPressed: _submitting
                                          ? null
                                          : () => setState(() {
                                                _refCtrl.text =
                                                    pendingReferenceAmbiguity.suggestion;
                                                _confirmedReferenceValue =
                                                    pendingReferenceAmbiguity.suggestion;
                                              }),
                                      child: Text(l10n.scanRefUseSuggested),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ],
                        const SizedBox(height: 10),
                        TextField(
                          controller: _amountCtrl,
                          enabled: !_submitting,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          decoration: InputDecoration(labelText: l10n.scanAmountLabel),
                        ),
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                l10n.scanTimeLabel,
                                style: theme.textTheme.bodyMedium,
                              ),
                            ),
                            TextButton.icon(
                              onPressed: _submitting ? null : _pickDateTime,
                              icon: const Icon(Icons.schedule_rounded, size: 18),
                              label: Text(
                                _transactionAt != null
                                    ? OwnerFormat.dateTime(_transactionAt)
                                    : _transactionDate != null
                                        ? l10n.scanDateOnly(_transactionDate!)
                                        : l10n.scanTimeNotSet,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        TextField(
                          controller: _payerNameCtrl,
                          enabled: !_submitting,
                          textCapitalization: TextCapitalization.words,
                          decoration: InputDecoration(labelText: l10n.scanPayerNameLabel),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _payerPhoneCtrl,
                          enabled: !_submitting,
                          keyboardType: TextInputType.phone,
                          decoration: InputDecoration(labelText: l10n.scanPayerPhoneLabel),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _payerAccountCtrl,
                          enabled: !_submitting,
                          decoration: InputDecoration(
                            labelText: l10n.scanPayerAccountLabel,
                            hintText: l10n.scanAccountMaskedHint,
                          ),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _receiverNameCtrl,
                          enabled: !_submitting,
                          textCapitalization: TextCapitalization.words,
                          decoration: InputDecoration(labelText: l10n.scanReceiverNameLabel),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _receiverAccountCtrl,
                          enabled: !_submitting,
                          decoration: InputDecoration(
                            labelText: l10n.scanReceiverAccountLabel,
                            hintText: l10n.scanAccountMaskedHint,
                          ),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          l10n.scanCustomerLabel,
                          style: theme.textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w800),
                        ),
                        const SizedBox(height: 6),
                        if (widget.isOwner)
                          Row(
                            children: [
                              Expanded(
                                child: OutlinedButton.icon(
                                  onPressed: _submitting
                                      ? null
                                      : () async {
                                          final customer =
                                              await _pickOwnerCustomer(businessId);
                                          if (customer != null && mounted) {
                                            setState(() {
                                              _customerId = customer.id;
                                              _customerLabel = customer.displayName;
                                            });
                                          }
                                        },
                                  icon: const Icon(Icons.person_search_rounded, size: 18),
                                  label: Text(
                                    _customerLabel ?? l10n.ownerSelectCustomer,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ),
                              if (_customerId != null) ...[
                                const SizedBox(width: 6),
                                IconButton(
                                  tooltip: l10n.scanCustomerClear,
                                  onPressed: _submitting
                                      ? null
                                      : () => setState(() {
                                            _customerId = null;
                                            _customerLabel = null;
                                          }),
                                  icon: const Icon(Icons.close_rounded),
                                ),
                              ],
                            ],
                          )
                        else ...[
                          Text(
                            l10n.scanStaffCustomerHint,
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                            ),
                          ),
                          const SizedBox(height: 6),
                          TextField(
                            controller: _staffCustomerCtrl,
                            enabled: !_submitting,
                            decoration: InputDecoration(labelText: l10n.scanCustomerLabel),
                          ),
                        ],
                        if (_formError != null) ...[
                          const SizedBox(height: 10),
                          Text(
                            _formError!,
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: AppPalette.danger,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                        const SizedBox(height: 14),
                        FilledButton.icon(
                          onPressed: _submitting || !online ? null : _submit,
                          icon: _submitting
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : const Icon(Icons.send_rounded, size: 18),
                          label: Text(
                            _submitting ? l10n.scanSubmitting : l10n.scanSubmit,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  OwnerCard(
                    color: AppPalette.info.withValues(alpha: 0.06),
                    borderColor: AppPalette.info.withValues(alpha: 0.2),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Icon(Icons.shield_outlined, color: AppPalette.info, size: 20),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            l10n.scanSecurityNote,
                            style: theme.textTheme.bodySmall?.copyWith(height: 1.35),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_result != null) ...[
                    const SizedBox(height: 18),
                    _ScanResultCard(
                      result: _result!,
                      isOwner: widget.isOwner,
                      busy: _submitting,
                      onLink: _linkCandidate,
                      onOpenDetails: widget.isOwner
                          ? () => context.push('/owner/payments/${_result!.payment.id}')
                          : null,
                      onNewScan: _resetForm,
                    ),
                  ],
                  const SizedBox(height: 18),
                  OwnerSectionTitle(l10n.scanRecentTitle),
                  if (_loadingRecent)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: LinearProgressIndicator(),
                    )
                  else if (_recentFailed)
                    Text(
                      l10n.errorUnexpected,
                      style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                    )
                  else if (_recent.isEmpty)
                    OwnerCard(
                      child: Text(
                        l10n.scanRecentEmpty,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                        ),
                      ),
                    )
                  else
                    ..._recent.map(
                      (item) => Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: OwnerCard(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                          onTap: () {
                            if (widget.isOwner) {
                              context.push('/owner/payments/${item.id}');
                            } else {
                              _openStaffDetail(item);
                            }
                          },
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      OwnerFormat.etb(item.amountEtb),
                                      style: theme.textTheme.titleSmall
                                          ?.copyWith(fontWeight: FontWeight.w800),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${item.providerName} - ${item.transactionRef ?? l10n.scanNoReference}',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: theme.textTheme.bodySmall?.copyWith(
                                        color: theme.colorScheme.onSurface
                                            .withValues(alpha: 0.6),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  OwnerBadge(
                                    scanStatusLabel(l10n, item.scanStatus),
                                    color: scanStatusColor(item.scanStatus),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    OwnerFormat.dateTime(item.scannedAt ?? item.createdAt),
                                    style: theme.textTheme.labelSmall?.copyWith(
                                      color: theme.colorScheme.onSurface
                                          .withValues(alpha: 0.45),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
    );
  }
}

class _ScanResultCard extends StatelessWidget {
  const _ScanResultCard({
    required this.result,
    required this.isOwner,
    required this.busy,
    required this.onLink,
    required this.onOpenDetails,
    required this.onNewScan,
  });

  final PaymentScanResult result;
  final bool isOwner;
  final bool busy;
  final Future<void> Function(PaymentCandidate candidate) onLink;
  final VoidCallback? onOpenDetails;
  final VoidCallback onNewScan;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final payment = result.payment;
    final verification = result.receiptVerification ?? payment.receiptVerification;
    final hasVerification = verification != null;
    final statusColor = hasVerification
        ? receiptOutcomeColor(verification.outcome)
        : scanStatusColor(result.scanStatus);
    final badgeLabel = hasVerification
        ? receiptOutcomeLabel(l10n, verification.outcome)
        : scanStatusLabel(l10n, result.scanStatus);
    final conflictCodes = hasVerification
        ? <String>[
            ...verification.reasons,
            if (payment.failureReason != null &&
                !verification.reasons.contains(payment.failureReason))
              payment.failureReason!,
          ]
        : <String>[
            ...result.conflicts,
            if (payment.failureReason != null &&
                !result.conflicts.contains(payment.failureReason))
              payment.failureReason!,
          ];

    return OwnerCard(
      borderColor: statusColor.withValues(alpha: 0.4),
      color: statusColor.withValues(alpha: 0.05),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  l10n.scanResultTitle,
                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
              OwnerBadge(
                badgeLabel,
                color: statusColor,
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            OwnerFormat.etb(payment.amountEtb),
            style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            '${payment.providerName} - ${payment.transactionRef ?? l10n.scanNoReference}',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
            ),
          ),
          if (payment.isRewarded) ...[
            const SizedBox(height: 8),
            Text(
              '+${payment.coinsAwarded} ${l10n.commonCoins}',
              style: theme.textTheme.titleSmall?.copyWith(
                color: AppPalette.success,
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
          if (conflictCodes.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              l10n.scanConflictLabel,
              style: theme.textTheme.labelMedium?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 4),
            ...conflictCodes.map(
              (code) => Padding(
                padding: const EdgeInsets.only(bottom: 2),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(
                      padding: EdgeInsets.only(top: 5),
                      child: Icon(Icons.circle, size: 5, color: AppPalette.warning),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        hasVerification
                            ? receiptReasonLabel(l10n, code)
                            : scanConflictLabel(l10n, code),
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
          if (result.candidates.isNotEmpty) ...[
            const SizedBox(height: 12),
            const Divider(),
            const SizedBox(height: 6),
            Text(
              l10n.scanCandidatesTitle,
              style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 2),
            Text(
              isOwner ? l10n.scanCandidatesHint : l10n.scanStaffCandidatesHint,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
              ),
            ),
            const SizedBox(height: 8),
            ...result.candidates.map(
              (candidate) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    border: Border.all(
                      color: theme.colorScheme.outline.withValues(alpha: 0.4),
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${OwnerFormat.etb(candidate.amountEtb)} - ${candidate.providerName}',
                              style: theme.textTheme.bodyMedium
                                  ?.copyWith(fontWeight: FontWeight.w700),
                            ),
                          ),
                          Text(
                            OwnerFormat.dateTime(candidate.transactionAt),
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${candidate.transactionRef ?? l10n.scanNoReference}'
                        '${candidate.customerName != null ? ' - ${candidate.customerName}' : ''}',
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: [
                          OwnerBadge(
                            paymentSourceLabel(l10n, candidate.source),
                            color: AppPalette.info,
                          ),
                          if (candidate.smsMatched)
                            OwnerBadge(l10n.scanSmsMatched, color: AppPalette.success),
                          if (isOwner && busy == false)
                            TextButton(
                              onPressed: () => onLink(candidate),
                              child: Text(l10n.scanLinkCandidate),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (isOwner && onOpenDetails != null)
                FilledButton.icon(
                  onPressed: onOpenDetails,
                  icon: const Icon(Icons.open_in_new_rounded, size: 18),
                  label: Text(l10n.scanOpenDetails),
                ),
              OutlinedButton.icon(
                onPressed: busy ? null : onNewScan,
                icon: const Icon(Icons.add_rounded, size: 18),
                label: Text(l10n.scanNewScan),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 118,
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

/// Camera sheet that returns the raw decoded QR payload. The payload is parsed
/// locally for a transaction reference only; links are never opened or fetched.
class _QrScannerSheet extends StatefulWidget {
  const _QrScannerSheet({required this.title});

  final String title;

  @override
  State<_QrScannerSheet> createState() => _QrScannerSheetState();
}

class _QrScannerSheetState extends State<_QrScannerSheet> {
  final _controller = MobileScannerController(detectionSpeed: DetectionSpeed.noDuplicates);
  bool _handled = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_handled) return;
    for (final barcode in capture.barcodes) {
      final raw = barcode.rawValue;
      if (raw != null && raw.trim().isNotEmpty) {
        _handled = true;
        HapticFeedback.mediumImpact();
        Navigator.of(context).pop(raw);
        return;
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text(widget.title),
        actions: [
          IconButton(
            tooltip: l10n.staffTorch,
            onPressed: () => _controller.toggleTorch(),
            icon: const Icon(Icons.flashlight_on_rounded),
          ),
        ],
      ),
      body: MobileScanner(
        controller: _controller,
        onDetect: _onDetect,
        fit: BoxFit.cover,
        errorBuilder: (context, error) => Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.no_photography_outlined, color: Colors.white54, size: 44),
                const SizedBox(height: 12),
                Text(
                  l10n.staffCameraError,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  l10n.staffCameraErrorBody,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white60, fontSize: 13),
                ),
                const SizedBox(height: 16),
                OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(),
                  style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                  child: Text(l10n.commonClose),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
