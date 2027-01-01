import 'package:dio/dio.dart';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/owner/application/owner_business_controller.dart';
import 'package:loyalty/features/owner/application/owner_payment_controller.dart';
import 'package:loyalty/features/owner/application/scan_prefill_controller.dart';
import 'package:loyalty/features/owner/data/owner_api.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/presentation/payment_scan_screen.dart';
import 'package:loyalty/features/staff/application/staff_controllers.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeOwnerApi extends OwnerApi {
  _FakeOwnerApi() : super(Dio());
  final List<PaymentScanRequest> captured = [];

  @override
  Future<List<PaymentItem>> scanPayments(String businessId) async => const [];

  @override
  Future<PaymentScanResult> verifyPaymentReceipt(
    String businessId,
    PaymentScanRequest request, {
    String? imagePath,
  }) =>
      scanPayment(businessId, request);

  @override
  Future<PaymentScanResult> scanPayment(
    String businessId,
    PaymentScanRequest request,
  ) async {
    captured.add(request);
    return PaymentScanResult.fromJson({
      'payment': {
        'id': 'p1',
        'businessId': businessId,
        'providerId': request.providerId,
        'providerName': 'Telebirr',
        'senderId': 'MANUAL',
        'transactionRef': request.transactionRef,
        'amountEtb': request.amountEtb,
        'transactionAt': '2026-12-29T10:00:00.000Z',
        'receivedAt': '2026-12-29T10:00:00.000Z',
        'status': 'PENDING',
        'verificationStatus': 'UNVERIFIED',
        'matchStatus': 'UNMATCHED',
        'rewardStatus': 'NOT_PROCESSED',
        'source': 'MANUAL',
        'smsMatched': false,
        'coinsAwarded': 0,
        'failureReason': 'SCAN_DATE_MISSING',
        'createdAt': '2026-12-29T10:00:00.000Z',
        'updatedAt': '2026-12-29T10:00:00.000Z',
      },
      'scanStatus': 'NEEDS_OWNER_REVIEW',
      'duplicate': false,
      'conflicts': ['SCAN_DATE_MISSING'],
      'candidates': [],
      'receiptVerification': {
        'outcome': 'MANUAL_REVIEW',
        'reasonCode': 'RECEIPT_LINK_MISSING',
        'reasons': ['RECEIPT_LINK_MISSING'],
        'receipt': {'status': 'NOT_CHECKED'},
        'verifiedAt': '2026-12-29T10:00:00.000Z',
      },
    });
  }
}

class _FakeStaffShiftController extends StaffShiftController {
  @override
  Future<StaffShift> build() async => StaffShift.fromJson({
        'business': {'id': 'biz-2', 'name': 'Staff Business', 'status': 'ACTIVE'},
        'coinRule': null,
        'totals': {
          'earnedCoins': 0,
          'redeemedCoins': 0,
          'earnCount': 0,
          'redeemCount': 0,
          'netCoins': 0,
        },
        'transactions': [],
        'nextCursor': null,
      });
}

Future<({ProviderContainer container, _FakeOwnerApi api})> _pumpScan(
  WidgetTester tester,
) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  final api = _FakeOwnerApi();
  final container = ProviderContainer(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      ownerApiProvider.overrideWithValue(api),
      activeOwnerBusinessProvider.overrideWithValue(
        const OwnedBusinessRef(id: 'biz-1', name: 'History Hotel', status: 'ACTIVE'),
      ),
      ownerOnlineProvider.overrideWith((ref) => Stream<bool>.value(true)),
      staffShiftControllerProvider.overrideWith(_FakeStaffShiftController.new),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        locale: const Locale('en'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: const PaymentScanScreen(isOwner: true),
      ),
    ),
  );
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  return (container: container, api: api);
}

void _mockClipboard(String? text) {
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
    if (call.method == 'Clipboard.getData') {
      return text == null ? null : <String, dynamic>{'text': text};
    }
    return null;
  });
  addTearDown(
    () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
  );
}

void main() {
  testWidgets('Paste SMS prefills untrusted credit form without date and never auto-submits',
      (tester) async {
    _mockClipboard(
      'Telebirr: You have received ETB 500.00 from Abebe Kebede. Transaction ID: TB12345678.',
    );
    final ctx = await _pumpScan(tester);
    expect(find.textContaining('History Hotel'), findsOneWidget);

    await tester.tap(find.text('Paste SMS'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('TB12345678'), findsOneWidget);
    expect(find.text('500.00'), findsOneWidget);
    // Change A: no date in text => time remains empty for bad-date review.
    expect(find.text('Not set (owner review required)'), findsOneWidget);
    expect(find.textContaining('Shared or pasted content is untrusted'), findsOneWidget);
    expect(ctx.api.captured, isEmpty); // nothing auto-submits

    await tester.ensureVisible(find.text('Submit scan'));
    await tester.pump();
    await tester.tap(find.text('Submit scan'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(ctx.api.captured, hasLength(1));
    final request = ctx.api.captured.single;
    expect(request.inputSource, 'PASTE');
    expect(request.captureType, 'MANUAL');
    expect(request.transactionAt, isNull);
    expect(request.transactionRef, 'TB12345678');
    expect(request.amountEtb, '500.00');
    expect(request.classification, 'INCOMING_PAYMENT');
    final json = request.toJson();
    expect(json.containsKey('transactionAt'), isFalse);
    expect(json.containsKey('smsFingerprint'), isFalse);
    expect(json.containsKey('smsDistinctive'), isFalse);
    // One result card: Manual review with a localized reason.
    expect(find.text('Manual review'), findsOneWidget);
    expect(
      find.text('No official receipt link was found. Review the payment manually.'),
      findsOneWidget,
    );
  });

  testWidgets('outgoing payer message prefills customer payer evidence and waits for owner SMS',
      (tester) async {
    _mockClipboard(
      'Telebirr: You have paid ETB 100.00 to Abebe Kebede. Transaction ID: TB87654321.',
    );
    final ctx = await _pumpScan(tester);
    await tester.tap(find.text('Paste SMS'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(
      find.textContaining('Customer payment evidence detected'),
      findsOneWidget,
    );
    expect(find.text('Continue with manual entry'), findsNothing);
    expect(find.text('TB87654321'), findsOneWidget);
    expect(ctx.api.captured, isEmpty);
  });

  testWidgets('shared image is kept for backend OCR/review when on-device OCR fails',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('wafa_share_ocr_fail');
    final file = File('${dir.path}/receipt.jpg')..writeAsBytesSync([1, 2, 3, 4]);
    final mlkit = const MethodChannel('google_mlkit_text_recognizer');
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(mlkit, (call) async {
      if (call.method == 'vision#startTextRecognizer') {
        throw PlatformException(code: 'ocr_failed');
      }
      return null;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(mlkit, null));

    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final api = _FakeOwnerApi();
    final container = ProviderContainer(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        ownerApiProvider.overrideWithValue(api),
        activeOwnerBusinessProvider.overrideWithValue(
          const OwnedBusinessRef(id: 'biz-1', name: 'History Hotel', status: 'ACTIVE'),
        ),
        ownerOnlineProvider.overrideWith((ref) => Stream<bool>.value(true)),
        staffShiftControllerProvider.overrideWith(_FakeStaffShiftController.new),
      ],
    );
    addTearDown(container.dispose);
    container.read(pendingScanRequestProvider.notifier).set(
          PendingScanRequest(
            id: 'share-img-fail',
            kind: 'image',
            source: 'SHARE',
            imagePath: file.path,
          ),
        );
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          locale: const Locale('en'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: const [
            AppLocalizations.delegate,
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: const PaymentScanScreen(isOwner: true),
        ),
      ),
    );
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    // Kept as pending upload so the backend can OCR it / return Manual review;
    // nothing is auto-submitted without the user's action.
    expect(file.existsSync(), isTrue);
    expect(api.captured, isEmpty);
    expect(container.read(pendingScanRequestProvider), isNull);
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  testWidgets('unrecognized message explains why and offers manual entry only',
      (tester) async {
    _mockClipboard('UnknownWallet: You have received ETB 100.00 from Abebe');
    final ctx = await _pumpScan(tester);
    await tester.tap(find.text('Paste SMS'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Continue with manual entry'), findsOneWidget);
    expect(
      find.text('The bank or wallet provider is not recognized.'),
      findsOneWidget,
    );
    await tester.tap(find.text('Continue with manual entry'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('100.00'), findsNothing);
    expect(ctx.api.captured, isEmpty);
  });
}
