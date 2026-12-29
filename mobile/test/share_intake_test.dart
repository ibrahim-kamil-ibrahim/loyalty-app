import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:loyalty/core/app_messenger.dart';
import 'package:loyalty/core/router/app_router.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/application/auth_controller.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/owner/application/scan_prefill_controller.dart';
import 'package:loyalty/features/owner/data/share_bridge.dart';
import 'package:loyalty/features/owner/presentation/share_intake_host.dart';
import 'package:loyalty/features/security/app_lock_controller.dart';
import 'package:loyalty/features/staff/application/staff_controllers.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeShareBridge implements ShareBridge {
  final _controller = StreamController<SharePayload>.broadcast();
  SharePayload? pending;
  final List<String> consumed = [];
  int listenerReadyCalls = 0;

  @override
  Stream<SharePayload> get shares => _controller.stream;

  @override
  Future<void> setListenerReady() async {
    listenerReadyCalls++;
  }

  @override
  Future<SharePayload?> getPendingShare() async => pending;

  @override
  Future<void> consumeShare(String shareId) async {
    consumed.add(shareId);
    if (pending?.shareId == shareId) pending = null;
  }

  void emit(SharePayload payload) => _controller.add(payload);

  @override
  void dispose() {
    _controller.close();
  }
}

class _FakeAuthController extends AuthController {
  _FakeAuthController(this.user);
  final AppUser? user;

  @override
  Future<AppUser?> build() async => user;
}

class _FakeAppLockController extends AppLockController {
  _FakeAppLockController(this.initial);
  final AppLockState initial;

  @override
  AppLockState build() => initial;

  void setLocked(bool locked) {
    state = state.copyWith(locked: locked);
  }
}

class _FakeStaffShiftController extends StaffShiftController {
  _FakeStaffShiftController(this.shift);
  final StaffShift shift;

  @override
  Future<StaffShift> build() async => shift;
}

StaffShift _staffShift(String businessId, String name) => StaffShift.fromJson({
      'business': {'id': businessId, 'name': name, 'status': 'ACTIVE'},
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

const _owner = AppUser(
  id: 'owner-1',
  phone: '+251911000001',
  role: UserRole.owner,
  status: 'ACTIVE',
  language: 'en',
  ownedBusinesses: [
    OwnedBusinessRef(id: 'biz-1', name: 'History Hotel', status: 'ACTIVE'),
  ],
);

const _staff = AppUser(
  id: 'staff-1',
  phone: '+251911000002',
  role: UserRole.staff,
  status: 'ACTIVE',
  language: 'en',
  staffBusinessId: 'biz-2',
);

const _client = AppUser(
  id: 'client-1',
  phone: '+251911000003',
  role: UserRole.client,
  status: 'ACTIVE',
  language: 'en',
);

GoRouter _testRouter() => GoRouter(
      initialLocation: '/start',
      routes: [
        GoRoute(
          path: '/start',
          builder: (context, state) => const Scaffold(body: Text('home')),
        ),
        GoRoute(
          path: '/owner/scan-payment',
          builder: (context, state) => const Scaffold(body: Text('owner scan')),
        ),
        GoRoute(
          path: '/staff/scan-payment',
          builder: (context, state) => const Scaffold(body: Text('staff scan')),
        ),
      ],
    );

Future<ProviderContainer> _pumpHost(
  WidgetTester tester, {
  required AppUser? user,
  required _FakeShareBridge bridge,
  bool locked = false,
  bool lockInitialized = true,
  _FakeAppLockController? lockController,
  StaffShift? shift,
}) async {
  SharedPreferences.setMockInitialValues({'app.locale': 'en'});
  final prefs = await SharedPreferences.getInstance();
  late _FakeAppLockController lock;
  final container = ProviderContainer(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      shareBridgeProvider.overrideWithValue(bridge),
      authControllerProvider.overrideWith(() => _FakeAuthController(user)),
      appLockControllerProvider.overrideWith(() {
        lock = lockController ??
            _FakeAppLockController(
              AppLockState(
                initialized: lockInitialized,
                hasPin: locked,
                biometricEnabled: false,
                biometricAvailable: false,
                locked: locked,
              ),
            );
        return lock;
      }),
      staffShiftControllerProvider.overrideWith(
        () => _FakeStaffShiftController(
          shift ?? _staffShift('biz-2', 'Staff Business'),
        ),
      ),
      routerProvider.overrideWith((ref) => _testRouter()),
    ],
  );
  addTearDown(container.dispose);
  final router = container.read(routerProvider);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp.router(
        locale: const Locale('en'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        scaffoldMessengerKey: rootScaffoldMessengerKey,
        routerConfig: router,
        builder: (context, child) => ShareIntakeHost(child: child),
      ),
    ),
  );
  await _flush(tester);
  return container;
}

Future<void> _flush(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

void main() {
  testWidgets('cold-start owner share is consumed once and reaches owner scan screen',
      (tester) async {
    final bridge = _FakeShareBridge()
      ..pending = const SharePayload(
        shareId: 'share-1',
        kind: 'text',
        text: 'Telebirr: You have received ETB 500.00 from Abebe.',
      );
    final container = await _pumpHost(tester, user: _owner, bridge: bridge);

    await _flush(tester);
    expect(find.text('owner scan'), findsOneWidget);
    final request = container.read(pendingScanRequestProvider);
    expect(request?.source, 'SHARE');
    expect(request?.kind, 'text');
    expect(bridge.consumed, contains('share-1'));

    // Take the request as the scan screen does.
    container.read(pendingScanRequestProvider.notifier).take();
    expect(container.read(pendingScanRequestProvider), isNull);

    // Re-delivery of the same share (warm event or recents replay) is ignored.
    bridge.emit(const SharePayload(
      shareId: 'share-1',
      kind: 'text',
      text: 'Telebirr: You have received ETB 500.00 from Abebe.',
    ));
    bridge.pending = const SharePayload(
      shareId: 'share-1',
      kind: 'text',
      text: 'Telebirr: You have received ETB 500.00 from Abebe.',
    );
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await _flush(tester);
    expect(container.read(pendingScanRequestProvider), isNull);
    expect(bridge.consumed.where((id) => id == 'share-1').length, 1);
  });

  testWidgets('warm-start staff share navigates to staff scan screen', (tester) async {
    final bridge = _FakeShareBridge();
    final container = await _pumpHost(
      tester,
      user: _staff,
      bridge: bridge,
      shift: _staffShift('biz-2', 'Staff Business'),
    );
    expect(find.text('home'), findsOneWidget);

    bridge.emit(const SharePayload(
      shareId: 'share-warm',
      kind: 'text',
      text: 'Telebirr: You have received ETB 250.00 from Hana. Transaction ID: TB12345678.',
    ));
    await _flush(tester);
    expect(find.text('staff scan'), findsOneWidget);
    expect(container.read(pendingScanRequestProvider)?.id, 'share-warm');
  });

  testWidgets('client share is rejected with message and temp image deleted',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('wafa_share_client');
    final file = File('${dir.path}/receipt.jpg')..writeAsBytesSync([1, 2, 3, 4]);
    final bridge = _FakeShareBridge()
      ..pending = SharePayload(
        shareId: 'share-client',
        kind: 'image',
        path: file.path,
        mime: 'image/jpeg',
        byteSize: 4,
      );
    final container = await _pumpHost(tester, user: _client, bridge: bridge);

    await _flush(tester);
    expect(find.text('owner scan'), findsNothing);
    expect(find.text('staff scan'), findsNothing);
    expect(container.read(pendingScanRequestProvider), isNull);
    expect(find.textContaining('Only owners and staff'), findsOneWidget);
    expect(file.existsSync(), isFalse);
    dir.deleteSync(recursive: true);
  });

  testWidgets('logged-out share is rejected and discarded', (tester) async {
    final bridge = _FakeShareBridge()
      ..pending = const SharePayload(
        shareId: 'share-logged-out',
        kind: 'text',
        text: 'Telebirr: You have received ETB 100.00 from Abebe.',
      );
    final container = await _pumpHost(tester, user: null, bridge: bridge);

    await _flush(tester);
    expect(container.read(pendingScanRequestProvider), isNull);
    expect(find.textContaining('Sign in as an owner or staff'), findsOneWidget);
  });

  testWidgets('app lock holds pending share until unlock, then hands it off',
      (tester) async {
    final bridge = _FakeShareBridge()
      ..pending = const SharePayload(
        shareId: 'share-locked',
        kind: 'text',
        text: 'Telebirr: You have received ETB 300.00 from Abebe.',
      );
    final container = await _pumpHost(
      tester,
      user: _owner,
      bridge: bridge,
      locked: true,
    );
    await _flush(tester);
    expect(container.read(pendingScanRequestProvider), isNull);
    expect(find.text('owner scan'), findsNothing);

    final lock = container.read(appLockControllerProvider.notifier) as _FakeAppLockController;
    lock.setLocked(false);
    await _flush(tester);
    expect(container.read(pendingScanRequestProvider)?.id, 'share-locked');
    expect(find.text('owner scan'), findsOneWidget);
  });

  testWidgets('oversized shared image is rejected and temp file deleted',
      (tester) async {
    final dir = Directory.systemTemp.createTempSync('wafa_share_large');
    final file = File('${dir.path}/receipt.jpg')..writeAsBytesSync([1, 2, 3]);
    final bridge = _FakeShareBridge()
      ..pending = SharePayload(
        shareId: 'share-large',
        kind: 'image',
        path: file.path,
        mime: 'image/jpeg',
        byteSize: 20 * 1024 * 1024,
      );
    final container = await _pumpHost(tester, user: _owner, bridge: bridge);
    await _flush(tester);
    expect(container.read(pendingScanRequestProvider), isNull);
    expect(find.textContaining('too large'), findsOneWidget);
    expect(file.existsSync(), isFalse);
    dir.deleteSync(recursive: true);
  });
}
