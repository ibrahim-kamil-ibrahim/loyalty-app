import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/storage/prefs.dart';
import '../data/owner_api.dart';
import '../data/sms_monitoring_service.dart';
import '../domain/payment_fingerprint.dart';
import '../domain/payment_models.dart';
import '../domain/payment_providers.dart';
import 'owner_business_controller.dart';

final paymentProviderRegistryProvider =
    Provider<PaymentProviderRegistry>((ref) => PaymentProviderRegistry());

final smsMonitoringServiceProvider =
    Provider<SmsMonitoringService>((ref) => SmsMonitoringService());

/// Owner-side online indicator used to retry the durable payment outbox.
final ownerOnlineProvider = StreamProvider<bool>((ref) async* {
  final connectivity = Connectivity();
  bool online(List<ConnectivityResult> results) => !results.contains(ConnectivityResult.none);
  yield online(await connectivity.checkConnectivity());
  yield* connectivity.onConnectivityChanged.map(online);
});

class OwnerPaymentEvent {
  const OwnerPaymentEvent({
    required this.at,
    required this.kind,
    required this.providerName,
    this.amountEtb,
    this.customerName,
    this.paymentId,
    this.detail,
    this.httpStatus,
    this.errorMessage,
    this.transactionRef,
    this.rawSms,
  });

  final DateTime at;
  final String kind; // detected | rewarded | duplicate | ignored | unrecognized | error
  final String providerName;
  final String? amountEtb;
  final String? customerName;
  final String? paymentId;

  /// Parser reason (e.g. NO_CREDIT_INDICATOR) or backend error code.
  final String? detail;
  final int? httpStatus;
  final String? errorMessage;
  final String? transactionRef;

  /// Truncated SMS body kept only for unrecognized diagnostics.
  final String? rawSms;

  Map<String, dynamic> toJson() => {
        'at': at.toUtc().toIso8601String(),
        'kind': kind,
        'providerName': providerName,
        'amountEtb': amountEtb,
        'customerName': customerName,
        'paymentId': paymentId,
        'detail': detail,
        'httpStatus': httpStatus,
        'errorMessage': errorMessage,
        'transactionRef': transactionRef,
        'rawSms': rawSms,
      };

  factory OwnerPaymentEvent.fromJson(Map<String, dynamic> json) => OwnerPaymentEvent(
        at: DateTime.tryParse(json['at'] as String? ?? '')?.toUtc() ?? DateTime.now().toUtc(),
        kind: json['kind'] as String? ?? 'detected',
        providerName: json['providerName'] as String? ?? '',
        amountEtb: json['amountEtb'] as String?,
        customerName: json['customerName'] as String?,
        paymentId: json['paymentId'] as String?,
        detail: json['detail'] as String?,
        httpStatus: (json['httpStatus'] as num?)?.toInt(),
        errorMessage: json['errorMessage'] as String?,
        transactionRef: json['transactionRef'] as String?,
        rawSms: json['rawSms'] as String?,
      );
}

/// A parsed payment persisted locally until the backend acknowledges it.
/// Contains no raw SMS body; retries reuse the same idempotency keys so the
/// backend cannot award coins twice.
class PendingPaymentUpload {
  const PendingPaymentUpload({
    required this.businessId,
    required this.providerId,
    required this.providerName,
    required this.senderId,
    required this.amountEtb,
    required this.transactionAt,
    this.transactionDate,
    this.transactionTimeUnknown = false,
    required this.receivedAt,
    required this.parserVersion,
    this.transactionRef,
    this.customerPhone,
    this.customerName,
    this.payerAccountMasked,
    this.receiverName,
    this.receiverAccount,
    this.senderName,
    this.receiptUrl,
    this.parserTemplate,
    this.parserConfidence,
    this.parserReason,
    this.classification,
    this.currency,
    this.merchantInfo,
    this.clientKey,
    this.smsFingerprint,
    this.smsDistinctive = false,
    this.attempts = 0,
    this.lastError,
  });

  final String businessId;
  final String providerId;
  final String providerName;
  final String senderId;
  final String amountEtb;
  final DateTime transactionAt;
  final String? transactionDate;
  final bool transactionTimeUnknown;
  final DateTime receivedAt;
  final String parserVersion;
  final String? transactionRef;
  final String? customerPhone;
  final String? customerName;
  final String? payerAccountMasked;
  final String? receiverName;
  final String? receiverAccount;
  final String? senderName;
  final String? receiptUrl;
  final String? parserTemplate;
  final double? parserConfidence;
  final String? parserReason;
  final String? classification;
  final String? currency;
  final String? merchantInfo;
  final String? clientKey;

  /// SHA-256 sender+normalized-body hash for reference-less SMS. The raw SMS
  /// body is never persisted in the outbox.
  final String? smsFingerprint;
  final bool smsDistinctive;
  final int attempts;
  final String? lastError;

  bool get hasReference => transactionRef != null && transactionRef!.isNotEmpty;
  String get localKey => '$providerId:${transactionRef ?? smsFingerprint ?? clientKey ?? receivedAt.microsecondsSinceEpoch}';

  PendingPaymentUpload copyWith({int? attempts, String? lastError}) => PendingPaymentUpload(
        businessId: businessId,
        providerId: providerId,
        providerName: providerName,
        senderId: senderId,
        amountEtb: amountEtb,
        transactionAt: transactionAt,
        transactionDate: transactionDate,
        transactionTimeUnknown: transactionTimeUnknown,
        receivedAt: receivedAt,
        parserVersion: parserVersion,
        transactionRef: transactionRef,
        customerPhone: customerPhone,
        customerName: customerName,
        payerAccountMasked: payerAccountMasked,
        receiverName: receiverName,
        receiverAccount: receiverAccount,
        senderName: senderName,
        receiptUrl: receiptUrl,
        parserTemplate: parserTemplate,
        parserConfidence: parserConfidence,
        parserReason: parserReason,
        classification: classification,
        currency: currency,
        merchantInfo: merchantInfo,
        clientKey: clientKey,
        smsFingerprint: smsFingerprint,
        smsDistinctive: smsDistinctive,
        attempts: attempts ?? this.attempts,
        lastError: lastError ?? this.lastError,
      );

  Map<String, dynamic> toJson() => {
        'businessId': businessId,
        'providerId': providerId,
        'providerName': providerName,
        'senderId': senderId,
        'amountEtb': amountEtb,
        'transactionAt': transactionAt.toUtc().toIso8601String(),
        'transactionDate': transactionDate,
        'transactionTimeUnknown': transactionTimeUnknown,
        'receivedAt': receivedAt.toUtc().toIso8601String(),
        'parserVersion': parserVersion,
        'transactionRef': transactionRef,
        'customerPhone': customerPhone,
        'customerName': customerName,
        'payerAccountMasked': payerAccountMasked,
        'receiverName': receiverName,
        'receiverAccount': receiverAccount,
        'senderName': senderName,
        'receiptUrl': receiptUrl,
        'parserTemplate': parserTemplate,
        'parserConfidence': parserConfidence,
        'parserReason': parserReason,
        'classification': classification,
        'currency': currency,
        'merchantInfo': merchantInfo,
        'clientKey': clientKey,
        'smsFingerprint': smsFingerprint,
        'smsDistinctive': smsDistinctive,
        'attempts': attempts,
        'lastError': lastError,
      };

  factory PendingPaymentUpload.fromJson(Map<String, dynamic> json) => PendingPaymentUpload(
        businessId: json['businessId'] as String? ?? '',
        providerId: json['providerId'] as String? ?? '',
        providerName: json['providerName'] as String? ?? '',
        senderId: json['senderId'] as String? ?? '',
        amountEtb: (json['amountEtb'] ?? '0').toString(),
        transactionAt: DateTime.tryParse(json['transactionAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        transactionDate: json['transactionDate'] as String?,
        transactionTimeUnknown: json['transactionTimeUnknown'] as bool? ?? false,
        receivedAt: DateTime.tryParse(json['receivedAt'] as String? ?? '')?.toUtc() ??
            DateTime.now().toUtc(),
        parserVersion: json['parserVersion'] as String? ?? '',
        transactionRef: json['transactionRef'] as String?,
        customerPhone: json['customerPhone'] as String?,
        customerName: json['customerName'] as String?,
        payerAccountMasked: json['payerAccountMasked'] as String?,
        receiverName: json['receiverName'] as String?,
        receiverAccount: json['receiverAccount'] as String?,
        senderName: json['senderName'] as String?,
        receiptUrl: json['receiptUrl'] as String?,
        parserTemplate: json['parserTemplate'] as String?,
        parserConfidence: (json['parserConfidence'] as num?)?.toDouble(),
        parserReason: json['parserReason'] as String?,
        classification: json['classification'] as String?,
        currency: json['currency'] as String?,
        merchantInfo: json['merchantInfo'] as String?,
        clientKey: json['clientKey'] as String?,
        smsFingerprint: json['smsFingerprint'] as String?,
        smsDistinctive: json['smsDistinctive'] as bool? ?? false,
        attempts: (json['attempts'] as num?)?.toInt() ?? 0,
        lastError: json['lastError'] as String?,
      );
}

class OwnerPaymentState {
  const OwnerPaymentState({
    required this.settings,
    required this.status,
    this.events = const [],
    this.processing = false,
    this.lastError,
    this.pendingUploadCount = 0,
  });

  final PaymentProcessingSettings settings;
  final PaymentMonitoringStatus status;
  final List<OwnerPaymentEvent> events;
  final bool processing;
  final String? lastError;
  final int pendingUploadCount;

  OwnerPaymentState copyWith({
    PaymentProcessingSettings? settings,
    PaymentMonitoringStatus? status,
    List<OwnerPaymentEvent>? events,
    bool? processing,
    String? lastError,
    bool clearError = false,
    int? pendingUploadCount,
  }) =>
      OwnerPaymentState(
        settings: settings ?? this.settings,
        status: status ?? this.status,
        events: events ?? this.events,
        processing: processing ?? this.processing,
        lastError: clearError ? null : (lastError ?? this.lastError),
        pendingUploadCount: pendingUploadCount ?? this.pendingUploadCount,
      );
}

class OwnerPaymentController extends AsyncNotifier<OwnerPaymentState> {
  static const _maxEvents = 25;
  static const _settingsVersion = 2;
  Timer? _retryTimer;
  final Set<String> _registeredPaymentDevices = {};

  String _paymentDeviceId(SharedPreferences prefs) {
    final existing = prefs.getString(PrefKeys.ownerPaymentDeviceId);
    if (existing != null && existing.length >= 16) return existing;
    final random = Random.secure();
    final id = List.generate(16, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
    unawaited(prefs.setString(PrefKeys.ownerPaymentDeviceId, id));
    return id;
  }

  @override
  Future<OwnerPaymentState> build() async {
    ref.onDispose(() => _retryTimer?.cancel());
    final prefs = ref.read(sharedPreferencesProvider);
    var settings = _loadSettings(prefs.getString(PrefKeys.ownerPaymentSettings));
    final sms = ref.read(smsMonitoringServiceProvider);
    final permission = await sms.permissionStatus();
    final battery = await sms.batteryOptimizationStatus();
    final diagnostics = await sms.diagnostics();
    final nativeLastSmsAt = _timestampFromDiagnostics(diagnostics['lastReceivedAt']);

    // Never claim monitoring is active when permission is missing/revoked.
    if (settings.monitoringEnabled && permission != 'granted') {
      settings = settings.copyWith(monitoringEnabled: false);
      await _writeSettings(prefs, settings);
      await sms.setMonitoringEnabled(false);
    } else if (settings.monitoringEnabled && sms.isSupported) {
      // Keep the native receiver flag aligned after upgrades/reinstalls.
      await sms.setMonitoringEnabled(true);
    }

    final lastDetection = DateTime.tryParse(
      prefs.getString(PrefKeys.ownerLastPaymentDetection) ?? '',
    )?.toUtc();
    final lastSync = DateTime.tryParse(
      prefs.getString(PrefKeys.ownerLastPaymentSync) ?? '',
    )?.toUtc();
    final events = _loadEvents(prefs.getString(PrefKeys.ownerPaymentEvents));
    final pending = _loadPending(prefs.getString(PrefKeys.ownerPendingPaymentUploads));

    return OwnerPaymentState(
      settings: settings,
      status: PaymentMonitoringStatus(
        permissionStatus: permission,
        monitoringEnabled: settings.monitoringEnabled && permission == 'granted',
        platformSupported: sms.isSupported,
        lastDetectionAt: lastDetection,
        lastSyncAt: lastSync,
        batteryStatus: battery,
        nativeLastSmsAt: nativeLastSmsAt,
      ),
      events: events,
      pendingUploadCount: pending.length,
    );
  }

  PaymentProcessingSettings _loadSettings(String? raw) {
    if (raw == null || raw.isEmpty) return const PaymentProcessingSettings();
    try {
      final json = jsonDecode(raw) as Map<String, dynamic>;
      final version = (json['version'] as num?)?.toInt() ?? 1;
      final savedProviders = ((json['enabledProviderIds'] as List<dynamic>?) ?? const [])
          .map((e) => e.toString())
          .toSet();
      final legacy = version < _settingsVersion;
      return PaymentProcessingSettings(
        monitoringEnabled: json['monitoringEnabled'] as bool? ?? false,
        autoProcessTrusted: legacy ? true : (json['autoProcessTrusted'] as bool? ?? true),
        manualReviewUncertain: json['manualReviewUncertain'] as bool? ?? true,
        showNotificationPreview: json['showNotificationPreview'] as bool? ?? false,
        enabledProviderIds:
            legacy ? {...savedProviders, ...defaultPaymentProviderIds} : savedProviders,
      );
    } catch (_) {
      return const PaymentProcessingSettings();
    }
  }

  List<OwnerPaymentEvent> _loadEvents(String? raw) {
    if (raw == null || raw.isEmpty) return const [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list
          .whereType<Map<String, dynamic>>()
          .map(OwnerPaymentEvent.fromJson)
          .toList(growable: false);
    } catch (_) {
      return const [];
    }
  }

  List<PendingPaymentUpload> _loadPending(String? raw) {
    if (raw == null || raw.isEmpty) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list
          .whereType<Map<String, dynamic>>()
          .map(PendingPaymentUpload.fromJson)
          .where((item) => item.businessId.isNotEmpty && item.providerId.isNotEmpty)
          .toList();
    } catch (_) {
      return [];
    }
  }

  Map<String, dynamic> _settingsJson(PaymentProcessingSettings settings) => {
        'version': _settingsVersion,
        'monitoringEnabled': settings.monitoringEnabled,
        'autoProcessTrusted': settings.autoProcessTrusted,
        'manualReviewUncertain': settings.manualReviewUncertain,
        'showNotificationPreview': settings.showNotificationPreview,
        'enabledProviderIds': settings.enabledProviderIds.toList(),
      };

  Future<void> _writeSettings(SharedPreferences prefs, PaymentProcessingSettings settings) async {
    await prefs.setString(PrefKeys.ownerPaymentSettings, jsonEncode(_settingsJson(settings)));
  }

  Future<void> _savePending(List<PendingPaymentUpload> items) async {
    await ref.read(sharedPreferencesProvider).setString(
          PrefKeys.ownerPendingPaymentUploads,
          jsonEncode(items.map((item) => item.toJson()).toList()),
        );
  }

  Future<void> _appendEvent(OwnerPaymentEvent event) async {
    final current = state.value;
    if (current == null) return;
    final events = [event, ...current.events].take(_maxEvents).toList(growable: false);
    state = AsyncData(current.copyWith(events: events));
    await ref.read(sharedPreferencesProvider).setString(
          PrefKeys.ownerPaymentEvents,
          jsonEncode(events.map((e) => e.toJson()).toList()),
        );
  }

  DateTime? _timestampFromDiagnostics(dynamic value) {
    if (value == null) return null;
    final millis = value is num ? value.toInt() : int.tryParse('$value');
    if (millis == null || millis <= 0) return null;
    return DateTime.fromMillisecondsSinceEpoch(millis, isUtc: true);
  }

  Future<void> _updateStatus({
    String? permissionStatus,
    bool? monitoringEnabled,
    DateTime? lastDetectionAt,
    DateTime? lastSyncAt,
    String? lastError,
    String? batteryStatus,
    DateTime? nativeLastSmsAt,
  }) async {
    final current = state.value;
    if (current == null) return;
    final old = current.status;
    final status = PaymentMonitoringStatus(
      permissionStatus: permissionStatus ?? old.permissionStatus,
      monitoringEnabled: monitoringEnabled ?? old.monitoringEnabled,
      platformSupported: old.platformSupported,
      lastDetectionAt: lastDetectionAt ?? old.lastDetectionAt,
      lastSyncAt: lastSyncAt ?? old.lastSyncAt,
      lastError: lastError ?? old.lastError,
      batteryStatus: batteryStatus ?? old.batteryStatus,
      nativeLastSmsAt: nativeLastSmsAt ?? old.nativeLastSmsAt,
    );
    state = AsyncData(current.copyWith(status: status, lastError: lastError));
  }

  Future<void> refreshNativeDiagnostics() async {
    final sms = ref.read(smsMonitoringServiceProvider);
    final diagnostics = await sms.diagnostics();
    final nativeLast = _timestampFromDiagnostics(diagnostics['lastReceivedAt']);
    if (nativeLast != null) {
      await _updateStatus(nativeLastSmsAt: nativeLast);
    }
  }

  /// Enable monitoring: requires explicit owner action + Android permission.
  /// Returns true only if monitoring is actually active.
  Future<bool> enableMonitoring() async {
    final current = state.value;
    if (current == null) return false;
    final sms = ref.read(smsMonitoringServiceProvider);
    if (!sms.isSupported) {
      await _updateStatus(permissionStatus: 'unsupported', lastError: 'unsupported');
      return false;
    }
    var permission = await sms.permissionStatus();
    if (permission == 'permanentlyDenied') {
      await _updateStatus(permissionStatus: permission, monitoringEnabled: false);
      return false;
    }
    if (permission != 'granted') {
      permission = await sms.requestPermission();
    }
    if (permission != 'granted') {
      await _updateStatus(permissionStatus: permission, monitoringEnabled: false);
      return false;
    }
    await sms.setMonitoringEnabled(true);
    final settings = current.settings.copyWith(monitoringEnabled: true);
    await _writeSettings(ref.read(sharedPreferencesProvider), settings);
    state = AsyncData(current.copyWith(
      settings: settings,
      status: PaymentMonitoringStatus(
        permissionStatus: 'granted',
        monitoringEnabled: true,
        platformSupported: true,
        lastDetectionAt: current.status.lastDetectionAt,
        lastSyncAt: current.status.lastSyncAt,
        batteryStatus: current.status.batteryStatus,
        nativeLastSmsAt: current.status.nativeLastSmsAt,
      ),
      clearError: true,
    ));
    await refreshBatteryStatus();
    await drainIncoming();
    return true;
  }

  Future<void> disableMonitoring() async {
    final current = state.value;
    if (current == null) return;
    await ref.read(smsMonitoringServiceProvider).setMonitoringEnabled(false);
    _retryTimer?.cancel();
    final settings = current.settings.copyWith(monitoringEnabled: false);
    await _writeSettings(ref.read(sharedPreferencesProvider), settings);
    state = AsyncData(current.copyWith(
      settings: settings,
      status: PaymentMonitoringStatus(
        permissionStatus: current.status.permissionStatus,
        monitoringEnabled: false,
        platformSupported: current.status.platformSupported,
        lastDetectionAt: current.status.lastDetectionAt,
        lastSyncAt: current.status.lastSyncAt,
        lastError: current.status.lastError,
        batteryStatus: current.status.batteryStatus,
        nativeLastSmsAt: current.status.nativeLastSmsAt,
      ),
    ));
  }

  Future<void> refreshPermissionStatus() async {
    final current = state.value;
    if (current == null) return;
    final sms = ref.read(smsMonitoringServiceProvider);
    final permission = await sms.permissionStatus();
    if (permission == 'granted') {
      if (current.settings.monitoringEnabled) {
        await sms.setMonitoringEnabled(true);
      }
      await _updateStatus(
        permissionStatus: 'granted',
        monitoringEnabled: current.settings.monitoringEnabled,
      );
    } else if (permission != 'unknown') {
      if (current.settings.monitoringEnabled) {
        final settings = current.settings.copyWith(monitoringEnabled: false);
        await _writeSettings(ref.read(sharedPreferencesProvider), settings);
        await sms.setMonitoringEnabled(false);
        state = AsyncData(current.copyWith(settings: settings));
      }
      await _updateStatus(permissionStatus: permission, monitoringEnabled: false);
    }
    await refreshBatteryStatus();
  }

  Future<void> refreshBatteryStatus() async {
    final sms = ref.read(smsMonitoringServiceProvider);
    final battery = await sms.batteryOptimizationStatus();
    await _updateStatus(batteryStatus: battery);
  }

  Future<void> openPermissionSettings() =>
      ref.read(smsMonitoringServiceProvider).openAppSettings();

  Future<void> openBatterySettings() =>
      ref.read(smsMonitoringServiceProvider).openBatterySettings();

  Future<void> updateSettings(PaymentProcessingSettings settings) async {
    final current = state.value;
    if (current == null) return;
    await _writeSettings(ref.read(sharedPreferencesProvider), settings);
    state = AsyncData(current.copyWith(settings: settings));
  }

  Future<void> setProviderEnabled(String providerId, bool enabled) async {
    final current = state.value;
    if (current == null) return;
    final ids = {...current.settings.enabledProviderIds};
    if (enabled) {
      ids.add(providerId);
    } else {
      ids.remove(providerId);
    }
    await updateSettings(current.settings.copyWith(enabledProviderIds: ids));
  }

  Future<void> clearLocalEvents() async {
    final current = state.value;
    if (current == null) return;
    state = AsyncData(current.copyWith(events: const []));
    await ref.read(sharedPreferencesProvider).remove(PrefKeys.ownerPaymentEvents);
  }

  bool _draining = false;

  /// Serializes drains: the 4-second poll, resume, connectivity and manual
  /// button can fire together; without this guard the same SMS could be read
  /// twice before the native queue is cleared and produce duplicate events.
  Future<void> drainIncoming() async {
    if (_draining) return;
    _draining = true;
    try {
      await _drainIncomingInner();
    } finally {
      _draining = false;
    }
  }

  /// Drains queued SMS from the native receiver into the durable local outbox
  /// and then synchronizes the outbox with the backend.
  Future<void> _drainIncomingInner() async {
    final current = state.value;
    if (current == null || current.processing) return;
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;

    final sms = ref.read(smsMonitoringServiceProvider);
    final registry = ref.read(paymentProviderRegistryProvider);
    final prefs = ref.read(sharedPreferencesProvider);
    final settings = state.value!.settings;

    await refreshNativeDiagnostics();
    final messages = await sms.getPending();
    if (messages.isNotEmpty) {
      var pending = _loadPending(prefs.getString(PrefKeys.ownerPendingPaymentUploads));
      final knownKeys = pending.map((item) => item.localKey).toSet();

      for (final message in messages) {
        final result = registry.parse(
          message,
          enabledProviderIds: settings.enabledProviderIds,
        );
        final now = DateTime.now().toUtc();

        final parser = result.providerId == null
            ? null
            : registry.parserById(result.providerId!);
        final providerLabel = parser?.info.name ?? result.providerId ?? message.sender;

        if (result.status == PaymentParseStatus.ignored) {
          await _appendEvent(OwnerPaymentEvent(
            at: now,
            kind: 'ignored',
            providerName: providerLabel,
            detail: result.reason,
          ));
          continue;
        }
        if (result.status == PaymentParseStatus.unrecognized) {
          final preview = message.body.trim();
          final rawSms = message.body.length > 2000
              ? message.body.substring(0, 2000)
              : message.body;
          if (rawSms.trim().isNotEmpty) {
            try {
              await ref.read(ownerApiProvider).createSmsReview(
                    businessId,
                    senderId: message.sender,
                    rawSms: rawSms,
                    receivedAt: message.receivedAt,
                    providerId: result.providerId,
                  );
            } catch (_) {
              // The local detection event remains visible when the server
              // review queue is temporarily unreachable.
            }
          }
          await _appendEvent(OwnerPaymentEvent(
            at: now,
            kind: 'unrecognized',
            providerName: providerLabel,
            detail: result.reason,
            rawSms: preview.length > 500 ? preview.substring(0, 500) : preview,
          ));
          await prefs.setString(PrefKeys.ownerLastPaymentDetection, now.toIso8601String());
          await _updateStatus(lastDetectionAt: now);
          continue;
        }

        final payment = result.payment!;
        await prefs.setString(
          PrefKeys.ownerLastPaymentDetection,
          payment.receivedAt.toIso8601String(),
        );
        await _updateStatus(lastDetectionAt: payment.receivedAt);

        final referenceLess = payment.transactionRef == null;
        final smsFingerprint = referenceLess
            ? buildPaymentSmsFingerprint(senderId: message.sender, body: message.body)
            : null;
        final smsDistinctive =
            referenceLess ? smsHasDistinctiveValue(message.body) : false;
        final clientKey = referenceLess
            ? (smsFingerprint ??
                '${payment.providerId}:${payment.receivedAt.microsecondsSinceEpoch}')
            : null;
        final item = PendingPaymentUpload(
          businessId: businessId,
          providerId: payment.providerId,
          providerName: payment.providerName,
          senderId: payment.senderId,
          amountEtb: payment.amountEtb,
          transactionAt: payment.transactionAt ?? payment.receivedAt,
          transactionDate: payment.transactionDate,
          transactionTimeUnknown: payment.transactionTimeUnknown,
          receivedAt: payment.receivedAt,
          parserVersion: payment.parserVersion,
          transactionRef: payment.transactionRef,
          customerPhone: payment.customerPhone,
          customerName: payment.customerName,
          payerAccountMasked: payment.payerAccountMasked,
          receiverName: payment.receiverName,
          receiverAccount: payment.receiverAccount,
          senderName: payment.senderName,
          receiptUrl: payment.receiptUrl,
          parserTemplate: payment.parserTemplate,
          parserConfidence: payment.parserConfidence,
          parserReason: payment.parserReason,
          classification: payment.classification.apiValue,
          currency: payment.currency ?? 'ETB',
          merchantInfo: payment.merchantInfo,
          clientKey: clientKey,
          smsFingerprint: smsFingerprint,
          smsDistinctive: smsDistinctive,
        );
        if (!knownKeys.contains(item.localKey)) {
          pending.add(item);
          knownKeys.add(item.localKey);
        }
      }

      // Persist the parsed outbox BEFORE clearing the native raw-SMS queue so
      // a crash/network failure never loses a detected payment.
      await _savePending(pending);
      await sms.clearPending();
      final latest = state.value;
      if (latest != null) {
        state = AsyncData(latest.copyWith(pendingUploadCount: pending.length));
      }
    }

    await _processPendingQueue();
  }

  Future<void> _processPendingQueue() async {
    final current = state.value;
    if (current == null || current.processing) return;
    final prefs = ref.read(sharedPreferencesProvider);
    var pending = _loadPending(prefs.getString(PrefKeys.ownerPendingPaymentUploads));
    if (pending.isEmpty) {
      state = AsyncData(current.copyWith(pendingUploadCount: 0));
      return;
    }

    state = AsyncData(current.copyWith(
      processing: true,
      clearError: true,
      pendingUploadCount: pending.length,
    ));
    final api = ref.read(ownerApiProvider);
    var anyError = false;

    try {
      var index = 0;
      while (index < pending.length) {
        final item = pending[index];
        final settings = state.value?.settings ?? current.settings;
        final now = DateTime.now().toUtc();
        try {
          String? deviceId;
          if (item.providerId == 'ebirr' || item.providerId == 'telebirr') {
            deviceId = _paymentDeviceId(prefs);
            final registrationKey = '${item.businessId}:${item.providerId}:$deviceId';
            if (!_registeredPaymentDevices.contains(registrationKey)) {
              await api.registerPaymentDevice(
                item.businessId,
                providerId: item.providerId,
                deviceId: deviceId,
              );
              _registeredPaymentDevices.add(registrationKey);
            }
          }
          final ingested = await api.ingestPayment(
            item.businessId,
            providerId: item.providerId,
            senderId: item.senderId,
            amountEtb: item.amountEtb,
            transactionAt: item.transactionAt,
            transactionDate: item.transactionDate,
            transactionTimeUnknown: item.transactionTimeUnknown,
            transactionRef: item.transactionRef,
            customerPhone: item.customerPhone,
            customerName: item.customerName,
            payerAccountMasked: item.payerAccountMasked,
            receiverName: item.receiverName,
            receiverAccount: item.receiverAccount,
            senderName: item.senderName,
            receiptUrl: item.receiptUrl,
            merchantInfo: item.merchantInfo,
            clientKey: item.clientKey,
            smsFingerprint: item.smsFingerprint,
            smsDistinctive: item.smsFingerprint != null ? item.smsDistinctive : null,
            parserVersion: item.parserVersion,
            deviceId: deviceId,
            classification: item.classification,
            parserTemplate: item.parserTemplate,
            parserConfidence: item.parserConfidence,
            parserReason: item.parserReason,
            currency: item.currency,
            autoProcess: settings.autoProcessTrusted,
          );
          pending.removeAt(index);
          await _savePending(pending);
          final latest = state.value;
          if (latest != null) {
            state = AsyncData(latest.copyWith(pendingUploadCount: pending.length));
          }
          await prefs.setString(PrefKeys.ownerLastPaymentSync, now.toIso8601String());
          await _updateStatus(lastSyncAt: now);
          await _appendEvent(OwnerPaymentEvent(
            at: now,
            kind: ingested.duplicate
                ? 'duplicate'
                : ingested.rewardCoins != null
                    ? 'rewarded'
                    : 'detected',
            providerName: item.providerName,
            amountEtb: item.amountEtb,
            customerName: item.customerName ?? ingested.payment.customerName,
            paymentId: ingested.payment.id,
            transactionRef: item.transactionRef,
            detail: ingested.duplicate
                ? 'DUPLICATE'
                : ingested.rewardError ??
                    ingested.payment.failureReason ??
                    ingested.payment.status,
          ));
        } on ApiException catch (error) {
          final status = error.statusCode;
          final retryable =
              error.isNetworkError || status == null || status >= 500 || status == 429 || status == 408;
          if (retryable) {
            anyError = true;
            pending[index] = item.copyWith(
              attempts: item.attempts + 1,
              lastError: error.code,
            );
            await _savePending(pending);
            if (error.isNetworkError || status == 408 || status == 429) {
              break; // likely offline / throttled — retry later
            }
            index += 1;
          } else {
            // Permanent validation/auth rejection: keep a visible error event,
            // never silently drop the failure.
            pending.removeAt(index);
            await _savePending(pending);
            await _appendEvent(OwnerPaymentEvent(
              at: now,
              kind: 'error',
              providerName: item.providerName,
              amountEtb: item.amountEtb,
              transactionRef: item.transactionRef,
              detail: error.code,
              httpStatus: error.statusCode,
              errorMessage: error.message,
            ));
          }
        } catch (_) {
          anyError = true;
          pending[index] = item.copyWith(
            attempts: item.attempts + 1,
            lastError: 'UNKNOWN_ERROR',
          );
          await _savePending(pending);
          break;
        }
      }
    } finally {
      final latest = state.value ?? current;
      state = AsyncData(latest.copyWith(
        processing: false,
        lastError: anyError ? 'PROCESSING_ERROR' : latest.lastError,
        pendingUploadCount: pending.length,
      ));
      ref.invalidate(ownerPaymentsRefreshProvider);
      if (pending.isNotEmpty) _scheduleRetry();
    }
  }

  void _scheduleRetry() {
    _retryTimer?.cancel();
    _retryTimer = Timer(const Duration(seconds: 30), () {
      if (state.value != null) {
        unawaited(drainIncoming());
      }
    });
  }
}

/// Bumped after a drain so inbox/summary providers can refresh.
final ownerPaymentsRefreshProvider = StateProvider<int>((ref) => 0);

final ownerPaymentControllerProvider =
    AsyncNotifierProvider<OwnerPaymentController, OwnerPaymentState>(
  OwnerPaymentController.new,
);
