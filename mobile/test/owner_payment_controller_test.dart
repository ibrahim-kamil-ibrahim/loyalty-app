import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/owner/application/owner_business_controller.dart';
import 'package:loyalty/features/owner/application/owner_payment_controller.dart';
import 'package:loyalty/features/owner/data/owner_api.dart';
import 'package:loyalty/features/owner/data/sms_monitoring_service.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeSmsService extends SmsMonitoringService {
  String permission = 'denied';
  String requestResult = 'denied';
  String battery = 'ignoring';
  bool clearOnDisable = true;

  int requestCalls = 0;
  bool? monitoringEnabled;
  int clearCalls = 0;
  int appSettingsOpened = 0;
  int batterySettingsOpened = 0;
  final List<PaymentSms> pending = [];

  @override
  bool get isSupported => true;

  @override
  Future<String> permissionStatus() async => permission;

  @override
  Future<String> requestPermission() async {
    requestCalls += 1;
    permission = requestResult;
    return requestResult;
  }

  @override
  Future<void> setMonitoringEnabled(bool enabled) async {
    monitoringEnabled = enabled;
    if (!enabled && clearOnDisable) pending.clear();
  }

  @override
  Future<List<PaymentSms>> getPending() async => List.of(pending);

  @override
  Future<void> clearPending() async {
    clearCalls += 1;
    pending.clear();
  }

  @override
  Future<String> batteryOptimizationStatus() async => battery;

  @override
  Future<void> openAppSettings() async => appSettingsOpened += 1;

  @override
  Future<void> openBatterySettings() async => batterySettingsOpened += 1;
}

class _FakeOwnerApi extends OwnerApi {
  _FakeOwnerApi() : super(Dio());

  int failuresRemaining = 0;
  String failCode = 'CONNECTION_ERROR';
  final List<Map<String, dynamic>> calls = [];
  final List<Map<String, dynamic>> reviewCalls = [];
  final List<Map<String, dynamic>> deviceRegistrations = [];
  int sequence = 0;

  @override
  Future<void> createSmsReview(
    String businessId, {
    required String senderId,
    required String rawSms,
    required DateTime receivedAt,
    String? providerId,
  }) async {
    reviewCalls.add({
      'businessId': businessId,
      'senderId': senderId,
      'rawSms': rawSms,
      'receivedAt': receivedAt.toUtc().toIso8601String(),
      'providerId': providerId,
    });
  }

  @override
  Future<void> registerPaymentDevice(
    String businessId, {
    required String providerId,
    required String deviceId,
  }) async {
    deviceRegistrations.add({
      'businessId': businessId,
      'providerId': providerId,
      'deviceId': deviceId,
    });
  }

  @override
  Future<PaymentIngestResult> ingestPayment(
    String businessId, {
    required String providerId,
    required String senderId,
    required String amountEtb,
    required DateTime transactionAt,
    String? transactionDate,
    bool transactionTimeUnknown = false,
    String? transactionRef,
    String? customerPhone,
    String? customerName,
    String? payerAccountMasked,
    String? receiverName,
    String? receiverAccount,
    String? senderName,
    String? receiptUrl,
    String? merchantInfo,
    String? clientKey,
    String? smsFingerprint,
    bool? smsDistinctive,
    String? parserVersion,
    String? deviceId,
    String? classification,
    String? parserTemplate,
    double? parserConfidence,
    String? parserReason,
    String? currency,
    bool autoProcess = false,
  }) async {
    calls.add({
      'businessId': businessId,
      'providerId': providerId,
      'senderId': senderId,
      'amountEtb': amountEtb,
      'transactionRef': transactionRef,
      'customerPhone': customerPhone,
      'customerName': customerName,
      'payerAccountMasked': payerAccountMasked,
      'transactionDate': transactionDate,
      'transactionTimeUnknown': transactionTimeUnknown,
      'receiverName': receiverName,
      'receiverAccount': receiverAccount,
      'senderName': senderName,
      'receiptUrl': receiptUrl,
      'clientKey': clientKey,
      'smsFingerprint': smsFingerprint,
      'transactionAt': transactionAt,
      'smsDistinctive': smsDistinctive,
      'deviceId': deviceId,
      'classification': classification,
      'parserTemplate': parserTemplate,
      'parserConfidence': parserConfidence,
      'parserReason': parserReason,
      'currency': currency,
      'autoProcess': autoProcess,
    });
    if (failuresRemaining > 0) {
      failuresRemaining -= 1;
      throw ApiException(code: failCode, message: 'offline');
    }
    sequence += 1;
    final payment = PaymentItem(
      id: 'pay-$sequence',
      businessId: businessId,
      providerId: providerId,
      providerName: 'Telebirr',
      senderId: senderId,
      transactionRef: transactionRef,
      amountEtb: amountEtb,
      transactionAt: transactionAt,
      receivedAt: DateTime.now().toUtc(),
      status: autoProcess ? 'REWARDED' : 'VERIFIED',
      verificationStatus: 'VERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: autoProcess ? 'REWARDED' : 'NOT_PROCESSED',
      coinsAwarded: autoProcess ? 5 : 0,
      createdAt: DateTime.now().toUtc(),
      updatedAt: DateTime.now().toUtc(),
    );
    return PaymentIngestResult(
      payment: payment,
      duplicate: false,
      rewardCoins: autoProcess ? 5 : null,
    );
  }
}

PaymentSms _telebirrSms({String ref = 'TB12345678', String phone = '0911223344'}) => PaymentSms(
      sender: 'Telebirr',
      body: 'You have received 500.00 ETB from $phone. Transaction ID: $ref.',
      receivedAt: DateTime.utc(2026, 12, 28, 10),
    );

ProviderContainer _container({
  required SharedPreferences prefs,
  required _FakeSmsService sms,
  required OwnerApi api,
}) {
  final container = ProviderContainer(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      smsMonitoringServiceProvider.overrideWithValue(sms),
      ownerApiProvider.overrideWithValue(api),
      activeOwnerBusinessIdProvider.overrideWith((ref) => 'biz-1'),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('SMS permission and monitoring', () {
    test('permission denied leaves monitoring off and does not silently claim active', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final sms = _FakeSmsService()
        ..permission = 'denied'
        ..requestResult = 'denied';
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      final enabled = await container.read(ownerPaymentControllerProvider.notifier).enableMonitoring();

      expect(enabled, isFalse);
      expect(sms.requestCalls, 1);
      expect(sms.monitoringEnabled, isNot(true));
      final state = container.read(ownerPaymentControllerProvider).value!;
      expect(state.settings.monitoringEnabled, isFalse);
      expect(state.status.permissionStatus, 'denied');
      expect(state.status.monitoringEnabled, isFalse);
    });

    test('permanently denied permission is reported and does not re-prompt', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final sms = _FakeSmsService()..permission = 'permanentlyDenied';
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      final enabled = await container.read(ownerPaymentControllerProvider.notifier).enableMonitoring();

      expect(enabled, isFalse);
      expect(sms.requestCalls, 0);
      final state = container.read(ownerPaymentControllerProvider).value!;
      expect(state.status.permissionPermanentlyDenied, isTrue);
      expect(state.status.monitoringEnabled, isFalse);

      await container.read(ownerPaymentControllerProvider.notifier).openPermissionSettings();
      expect(sms.appSettingsOpened, 1);
    });

    test('granted permission enables native monitoring, persists across restart, and disables', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final sms = _FakeSmsService()
        ..permission = 'denied'
        ..requestResult = 'granted';
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      final enabled = await container.read(ownerPaymentControllerProvider.notifier).enableMonitoring();
      expect(enabled, isTrue);
      expect(sms.monitoringEnabled, isTrue);
      expect(container.read(ownerPaymentControllerProvider).value!.status.monitoringEnabled, isTrue);
      expect(prefs.getString(PrefKeys.ownerPaymentSettings), contains('"monitoringEnabled":true'));

      // Simulate app restart with same prefs: monitoring stays enabled and the
      // native receiver flag is re-synced.
      final sms2 = _FakeSmsService()..permission = 'granted';
      final container2 = _container(prefs: prefs, sms: sms2, api: _FakeOwnerApi());
      final restored = await container2.read(ownerPaymentControllerProvider.future);
      expect(restored.settings.monitoringEnabled, isTrue);
      expect(restored.status.monitoringEnabled, isTrue);
      expect(sms2.monitoringEnabled, isTrue);

      await container2.read(ownerPaymentControllerProvider.notifier).disableMonitoring();
      expect(sms2.monitoringEnabled, isFalse);
      expect(prefs.getString(PrefKeys.ownerPaymentSettings), contains('"monitoringEnabled":false'));
    });

    test('revoked permission on startup disables monitoring instead of claiming active', () async {
      SharedPreferences.setMockInitialValues({
        PrefKeys.ownerPaymentSettings: jsonEncode({
          'version': 2,
          'monitoringEnabled': true,
          'autoProcessTrusted': true,
          'enabledProviderIds': ['telebirr'],
        }),
      });
      final prefs = await SharedPreferences.getInstance();
      final sms = _FakeSmsService()..permission = 'denied';
      final container = _container(prefs: prefs, sms: sms, api: _FakeOwnerApi());

      final state = await container.read(ownerPaymentControllerProvider.future);
      expect(state.settings.monitoringEnabled, isFalse);
      expect(state.status.monitoringEnabled, isFalse);
      expect(sms.monitoringEnabled, isFalse);
    });

    test('battery optimization warning state and shortcut work', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..battery = 'optimized';
      final container = _container(prefs: prefs, sms: sms, api: _FakeOwnerApi());
      final state = await container.read(ownerPaymentControllerProvider.future);
      expect(state.status.batteryOptimized, isTrue);
      await container.read(ownerPaymentControllerProvider.notifier).openBatterySettings();
      expect(sms.batterySettingsOpened, 1);
    });
  });

  group('auto-process, durable queue, and retry', () {
    test('auto-process defaults off for new and legacy settings', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final container = _container(
        prefs: prefs,
        sms: _FakeSmsService()..permission = 'granted',
        api: _FakeOwnerApi(),
      );
      final initial = await container.read(ownerPaymentControllerProvider.future);
      expect(initial.settings.autoProcessTrusted, isFalse);

      SharedPreferences.setMockInitialValues({
        PrefKeys.ownerPaymentSettings: jsonEncode({
          'version': 1,
          'monitoringEnabled': false,
          'enabledProviderIds': ['telebirr'],
        }),
      });
      final legacyPrefs = await SharedPreferences.getInstance();
      final legacyContainer = _container(
        prefs: legacyPrefs,
        sms: _FakeSmsService()..permission = 'granted',
        api: _FakeOwnerApi(),
      );
      final legacy = await legacyContainer.read(ownerPaymentControllerProvider.future);
      expect(legacy.settings.autoProcessTrusted, isFalse);
    });

    Future<SharedPreferences> enabledPrefs({
      bool autoProcess = true,
      List<String> providers = const ['telebirr'],
    }) async {
      SharedPreferences.setMockInitialValues({
        PrefKeys.ownerPaymentSettings: jsonEncode({
          'version': 2,
          'monitoringEnabled': true,
          'autoProcessTrusted': autoProcess,
          'enabledProviderIds': providers,
        }),
      });
      return SharedPreferences.getInstance();
    }

    test('Auto-process enabled sends autoProcess=true; disabled keeps manual and persists setting', () async {
      final prefs = await enabledPrefs(autoProcess: false);
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(_telebirrSms(ref: 'TB11111111'));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(api.calls.single['autoProcess'], isFalse);

      await container
          .read(ownerPaymentControllerProvider.notifier)
          .updateSettings(
            container.read(ownerPaymentControllerProvider).value!.settings.copyWith(
                  autoProcessTrusted: true,
                ),
          );
      sms.pending.add(_telebirrSms(ref: 'TB22222222'));
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(api.calls.last['autoProcess'], isTrue);
      expect(prefs.getString(PrefKeys.ownerPaymentSettings), contains('"autoProcessTrusted":true'));
    });

    test('Telebirr registers the owner device once and sends parser metadata for verification', () async {
      final prefs = await enabledPrefs(providers: ['telebirr']);
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: '127',
          body:
              'Dear TEST HOTEL You have received ETB 1,250.00 payment from '
              '25191****000 mobile number on 28/12/2026 14:59:35.Your transaction '
              'number is TST4A1AA1A. Your current balance is ETB 10,000.00. '
              'Thank you for using telebirr Ethio telecom',
          receivedAt: DateTime.utc(2026, 12, 28, 11, 59, 40),
        ));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      final deviceId = prefs.getString(PrefKeys.ownerPaymentDeviceId);
      expect(deviceId, isNotNull);
      expect(api.deviceRegistrations, [
        {'businessId': 'biz-1', 'providerId': 'telebirr', 'deviceId': deviceId},
      ]);
      final call = api.calls.single;
      expect(call['providerId'], 'telebirr');
      expect(call['senderId'], '127');
      expect(call['transactionRef'], 'TST4A1AA1A');
      expect(call['amountEtb'], '1250.00');
      expect(call['deviceId'], deviceId);
      expect(call['classification'], 'INCOMING_PAYMENT');
      expect(call['parserTemplate'], 'telebirr-merchant-received-v1');
      expect(call['parserConfidence'] as double, greaterThanOrEqualTo(0.75));
      expect(call['currency'], 'ETB');
      expect(call['autoProcess'], isTrue);

      sms.pending.add(PaymentSms(
        sender: 'Telebirr',
        body:
            'You have received 500.00 ETB from 0911223344 on 28/12/2026 15:00:01. '
            'Transaction ID: TB22222222.',
        receivedAt: DateTime.utc(2026, 12, 28, 12, 0, 5),
      ));
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(api.deviceRegistrations, hasLength(1));
      expect(api.calls.last['providerId'], 'telebirr');
      expect(api.calls.last['deviceId'], deviceId);
      expect(api.calls.last['transactionRef'], 'TB22222222');
    });

    test('unknown Telebirr SMS goes to the server review queue and never enters payment ingest', () async {
      final prefs = await enabledPrefs(providers: ['telebirr']);
      const body = 'Telebirr: Your account balance is ETB 500.00. Download the app today.';
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: '127',
          body: body,
          receivedAt: DateTime.utc(2026, 12, 28, 12, 1),
        ));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      expect(api.calls, isEmpty);
      expect(api.reviewCalls, hasLength(1));
      expect(api.reviewCalls.single['providerId'], 'telebirr');
      expect(api.reviewCalls.single['rawSms'], body);
      final state = container.read(ownerPaymentControllerProvider).value!;
      expect(state.events.first.kind, 'unrecognized');
    });

    test('EBirr registers the owner device once and sends its id for automatic verification', () async {
      final prefs = await enabledPrefs(providers: ['ebirr']);
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(
          PaymentSms(
            sender: 'EBIRR',
            body:
                '[–EBIRR-KAAFI–] Ref:803054471133\nConfirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35',
            receivedAt: DateTime.utc(2026, 12, 30, 15, 20),
          ),
        );
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      final deviceId = prefs.getString(PrefKeys.ownerPaymentDeviceId);
      expect(deviceId, isNotNull);
      expect(api.deviceRegistrations, [
        {'businessId': 'biz-1', 'providerId': 'ebirr', 'deviceId': deviceId},
      ]);
      expect(api.calls.single['providerId'], 'ebirr');
      expect(api.calls.single['transactionRef'], '803054471133');
      expect(api.calls.single['deviceId'], deviceId);
      expect(api.calls.single['customerPhone'], '+251980030903');
      expect(api.calls.single['autoProcess'], isTrue);

      sms.pending.add(
        PaymentSms(
          sender: 'EBIRR',
          body:
              '[–EBIRR-KAAFI–] Ref:803054471134\nConfirmed. ETB7 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:15:35',
          receivedAt: DateTime.utc(2026, 12, 30, 15, 21),
        ),
      );
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(api.deviceRegistrations, hasLength(1));
      expect(api.calls.last['deviceId'], deviceId);
    });

    test('EBirr backend outage persists parsed SMS and retries safely after app restart', () async {
      final prefs = await enabledPrefs(providers: ['ebirr']);
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(
          PaymentSms(
            sender: 'EBIRR',
            body:
                '[-EBIRR-KAAFI-] Ref:803054471140\nConfirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35',
            receivedAt: DateTime.utc(2026, 12, 30, 15, 20),
          ),
        );
      final api = _FakeOwnerApi()..failuresRemaining = 1;
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(sms.pending, isEmpty);
      expect(api.calls, hasLength(1));
      expect(container.read(ownerPaymentControllerProvider).value!.pendingUploadCount, 1);
      expect(prefs.getString(PrefKeys.ownerPendingPaymentUploads), contains('803054471140'));
      expect(
        prefs.getString(PrefKeys.ownerPendingPaymentUploads),
        isNot(contains('Confirmed. ETB5')),
      );

      final api2 = _FakeOwnerApi();
      final sms2 = _FakeSmsService()..permission = 'granted';
      final container2 = _container(prefs: prefs, sms: sms2, api: api2);
      final restored = await container2.read(ownerPaymentControllerProvider.future);
      expect(restored.pendingUploadCount, 1);
      await container2.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      expect(api2.calls, hasLength(1));
      expect(api2.calls.single['transactionRef'], '803054471140');
      expect(api2.deviceRegistrations, hasLength(1));
      expect(
        container2.read(ownerPaymentControllerProvider).value!.pendingUploadCount,
        0,
      );
      expect(prefs.getString(PrefKeys.ownerPendingPaymentUploads), '[]');
    });

    test('network failure persists parsed payment, survives restart and retries idempotently', () async {
      final prefs = await enabledPrefs();
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(_telebirrSms(ref: 'TBOFFLINE01'));
      final api = _FakeOwnerApi()..failuresRemaining = 1;
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      // Native queue cleared after durable persist; pending outbox kept.
      expect(sms.pending, isEmpty);
      expect(api.calls.length, 1);
      final saved = jsonDecode(prefs.getString(PrefKeys.ownerPendingPaymentUploads)!) as List;
      expect(saved, hasLength(1));
      expect((saved.first as Map)['attempts'], 1);
      expect(container.read(ownerPaymentControllerProvider).value!.pendingUploadCount, 1);
      // Parsed data persisted without raw SMS body.
      expect(prefs.getString(PrefKeys.ownerPendingPaymentUploads), isNot(contains('You have received')));

      // Simulate process restart: a fresh controller reads the outbox and retries.
      final api2 = _FakeOwnerApi();
      final sms2 = _FakeSmsService()..permission = 'granted';
      final container2 = _container(prefs: prefs, sms: sms2, api: api2);
      final restored = await container2.read(ownerPaymentControllerProvider.future);
      expect(restored.pendingUploadCount, 1);
      await container2.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      expect(api2.calls, hasLength(1));
      expect(api2.calls.first['transactionRef'], 'TBOFFLINE01');
      expect(api2.calls.first['autoProcess'], isTrue);
      expect(container2.read(ownerPaymentControllerProvider).value!.pendingUploadCount, 0);
      expect(prefs.getString(PrefKeys.ownerPendingPaymentUploads), '[]');
    });

    test('missing-reference client key is stable across retries and deduplicated locally', () async {
      final prefs = await enabledPrefs();
      final noRef = PaymentSms(
        sender: 'Telebirr',
        body: 'You have received 500.00 ETB from 0911223344.',
        receivedAt: DateTime.utc(2026, 12, 28, 12),
      );
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.addAll([noRef, noRef]); // same broadcast queued twice
      final api = _FakeOwnerApi()..failuresRemaining = 1;
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      final saved = jsonDecode(prefs.getString(PrefKeys.ownerPendingPaymentUploads)!) as List;
      expect(saved, hasLength(1));
      final firstCall = api.calls.single;
      expect(firstCall['clientKey'], isNotNull);
      expect(firstCall['smsFingerprint'], isNotNull);
      expect((firstCall['smsFingerprint'] as String).length, 64);
      expect(firstCall['smsFingerprint'], firstCall['clientKey']);
      expect(firstCall['smsDistinctive'], isFalse);
      expect(firstCall['autoProcess'], isTrue);
      expect(
        prefs.getString(PrefKeys.ownerPendingPaymentUploads),
        isNot(contains('You have received')),
      );

      final api2 = _FakeOwnerApi();
      final container2 = _container(prefs: prefs, sms: _FakeSmsService()..permission = 'granted', api: api2);
      await container2.read(ownerPaymentControllerProvider.future);
      await container2.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      expect(api2.calls.single['clientKey'], firstCall['clientKey']);
      expect(api2.calls.single['smsFingerprint'], firstCall['smsFingerprint']);
      expect(api2.calls.single['autoProcess'], isTrue);
    });

    test('CBE reference-less SMS uploads only hash + distinctiveness, never raw body', () async {
      final prefs = await enabledPrefs(providers: const ['cbe']);
      const body = 'Dear Customer, your account 1*******2276 has been credited with '
          'ETB 1,000.00 from Abebe Kebede account 1*******9123 on 2026-12-29 10:28:00. '
          'Your current balance is ETB 5,000.00.';
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: 'CBE',
          body: body,
          receivedAt: DateTime.utc(2026, 12, 29, 7, 31),
        ));
      final api = _FakeOwnerApi()..failuresRemaining = 1;
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      final call = api.calls.single;
      expect(call['providerId'], 'cbe');
      expect(call['senderId'], 'CBE');
      expect(call['customerName'], 'Abebe Kebede');
      expect(call['payerAccountMasked'], '1*******9123');
      expect(call['smsFingerprint'], hasLength(64));
      expect(RegExp(r'^[a-f0-9]{64}$').hasMatch(call['smsFingerprint'] as String), isTrue);
      expect(call['smsDistinctive'], isTrue);
      expect(call['autoProcess'], isTrue);
      final persisted = prefs.getString(PrefKeys.ownerPendingPaymentUploads)!;
      expect(persisted, contains('"smsFingerprint":"${call['smsFingerprint']}"'));
      expect(persisted, contains('"smsDistinctive":true'));
      // Receiver evidence is a structured retry field now required by the
      // server's receiver check; the raw SMS wording is still never persisted.
      expect(call['receiverAccount'], '1*******2276');
      expect(persisted, contains('"receiverAccount":"1*******2276"'));
      expect(persisted, isNot(contains('credited with')));
      expect(persisted, isNot(contains('Dear Customer')));
    });

    test('reference-less SMS without timestamp/balance is marked non-distinctive', () async {
      final prefs = await enabledPrefs(providers: const ['cbe']);
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: 'CBE',
          body: 'Dear Customer, your account has been credited with ETB 500.00 '
              'from Abebe Kebede.',
          receivedAt: DateTime.utc(2026, 12, 29, 7, 31),
        ));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      expect(api.calls.single['smsDistinctive'], isFalse);
      expect(api.calls.single['smsFingerprint'], hasLength(64));
    });

    test('EBirr flexible SMS uploads parser classification/template/confidence metadata', () async {
      final prefs = await enabledPrefs(providers: const ['ebirr']);
      const body =
          '[–EBIRR-KAAFI–] Ref:803054471133\n'
          'Confirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35';
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: '-EBIRR-KAAFI-',
          body: body,
          receivedAt: DateTime.utc(2026, 12, 30, 15, 14, 35),
        ));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      final call = api.calls.single;
      expect(call['providerId'], 'ebirr');
      expect(call['senderId'], '-EBIRR-KAAFI-');
      expect(call['amountEtb'], '5');
      expect(call['transactionRef'], '803054471133');
      expect(call['customerName'], 'Ibrahim kamil Ibrahim');
      expect(call['classification'], 'INCOMING_PAYMENT');
      expect(call['parserTemplate'], 'ebirr-kaafi-ref-confirmed-v1');
      expect(call['parserConfidence'] as double, greaterThanOrEqualTo(0.9));
      expect(call['currency'], 'ETB');
      final persisted = prefs.getString(PrefKeys.ownerPendingPaymentUploads)!;
      expect(persisted, '[]');
      expect(persisted, isNot(contains('Ibrahim kamil Ibrahim')));
    });

    test('unknown EBirr SMS goes to the server review queue and never enters payment ingest', () async {
      final prefs = await enabledPrefs(providers: const ['ebirr']);
      const body = 'EBIRR: Your EBirr balance is ETB 500.00. Visit our app for offers.';
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(PaymentSms(
          sender: 'EBIRR',
          body: body,
          receivedAt: DateTime.utc(2026, 12, 30, 15, 20),
        ));
      final api = _FakeOwnerApi();
      final container = _container(prefs: prefs, sms: sms, api: api);
      await container.read(ownerPaymentControllerProvider.future);
      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();

      expect(api.calls, isEmpty);
      expect(api.reviewCalls, hasLength(1));
      expect(api.reviewCalls.single['senderId'], 'EBIRR');
      expect(api.reviewCalls.single['rawSms'], body);
      expect(api.reviewCalls.single['providerId'], 'ebirr');
      final state = container.read(ownerPaymentControllerProvider).value!;
      expect(state.events.first.kind, 'unrecognized');
    });

    test('permanent backend rejection removes item and records visible error event', () async {
      final prefs = await enabledPrefs();
      final sms = _FakeSmsService()
        ..permission = 'granted'
        ..pending.add(_telebirrSms(ref: 'TBBADREJECT1'));
      // Use 422 response-style ApiException (non-retryable).
      final container = _container(prefs: prefs, sms: sms, api: _RejectingOwnerApi());
      await container.read(ownerPaymentControllerProvider.future);

      await container.read(ownerPaymentControllerProvider.notifier).drainIncoming();
      final state = container.read(ownerPaymentControllerProvider).value!;
      expect(state.pendingUploadCount, 0);
      expect(state.events.first.kind, 'error');
      expect(state.events.first.detail, contains('UNSUPPORTED_PAYMENT_PROVIDER'));
    });
  });
}

class _RejectingOwnerApi extends OwnerApi {
  _RejectingOwnerApi() : super(Dio());

  @override
  Future<void> registerPaymentDevice(
    String businessId, {
    required String providerId,
    required String deviceId,
  }) async {}

  @override
  Future<PaymentIngestResult> ingestPayment(
    String businessId, {
    required String providerId,
    required String senderId,
    required String amountEtb,
    required DateTime transactionAt,
    String? transactionDate,
    bool transactionTimeUnknown = false,
    String? transactionRef,
    String? customerPhone,
    String? customerName,
    String? payerAccountMasked,
    String? receiverName,
    String? receiverAccount,
    String? senderName,
    String? receiptUrl,
    String? merchantInfo,
    String? clientKey,
    String? smsFingerprint,
    bool? smsDistinctive,
    String? parserVersion,
    String? deviceId,
    String? classification,
    String? parserTemplate,
    double? parserConfidence,
    String? parserReason,
    String? currency,
    bool autoProcess = false,
  }) async {
    throw ApiException(
      statusCode: 422,
      code: 'UNSUPPORTED_PAYMENT_PROVIDER',
      message: 'Provider not supported',
    );
  }
}
