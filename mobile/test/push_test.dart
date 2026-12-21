import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:loyalty/core/router/app_router.dart';
import 'package:loyalty/core/session/session_manager.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/push/data/push_api.dart';
import 'package:loyalty/features/push/messaging_facade.dart';
import 'package:loyalty/features/push/push_host.dart';
import 'package:loyalty/features/push/push_service.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/in_memory_token_storage.dart';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

class FakeMessagingFacade implements MessagingFacade {
  bool permissionGranted = true;
  bool throwOnToken = false;
  bool throwOnChannel = false;
  String? token = 'device-token';
  bool tokenDeleted = false;
  RemoteMessage? initialMessage;
  final List<({String id, String name})> channelsCreated = [];

  final StreamController<String> tokenController = StreamController<String>.broadcast();
  final StreamController<RemoteMessage> messageController =
      StreamController<RemoteMessage>.broadcast();
  final StreamController<RemoteMessage> openedController =
      StreamController<RemoteMessage>.broadcast();

  void dispose() {
    tokenController.close();
    messageController.close();
    openedController.close();
  }

  @override
  Future<bool> requestPermission() async => permissionGranted;

  @override
  Future<String?> getToken() async {
    if (throwOnToken) throw StateError('FCM unavailable');
    return token;
  }

  @override
  Future<void> deleteToken() async {
    if (throwOnToken) throw StateError('FCM unavailable');
    tokenDeleted = true;
    token = null;
  }

  @override
  Stream<String> get onTokenRefresh => tokenController.stream;

  @override
  Stream<RemoteMessage> get onMessage => messageController.stream;

  @override
  Stream<RemoteMessage> get onMessageOpenedApp => openedController.stream;

  @override
  Future<RemoteMessage?> getInitialMessage() async => initialMessage;

  @override
  Future<void> createNotificationChannel({required String id, required String name}) async {
    if (throwOnChannel) throw StateError('no channel');
    channelsCreated.add((id: id, name: name));
  }
}

class FakePushApi implements PushApi {
  final List<({String token, String platform})> registers = [];
  final List<String> unregisters = [];
  bool fail = false;

  @override
  Future<void> register(String token, String platform) async {
    if (fail) throw Exception('push api down');
    registers.add((token: token, platform: platform));
  }

  @override
  Future<void> unregister(String token) async {
    if (fail) throw Exception('push api down');
    unregisters.add(token);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Runs `PushService.register` / `unregister` with a real `Ref`.
final registerRun = FutureProvider<void>((ref) => PushService.register(ref));
final unregisterRun = FutureProvider<void>((ref) => PushService.unregister(ref));

RemoteMessage notificationMessage({String title = 'Coins earned', String body = '+30 coins'}) {
  return RemoteMessage(
    messageId: 'm-1',
    notification: RemoteNotification(title: title, body: body),
    data: const {'type': 'coins_earned'},
  );
}

GoRouter makeRouter() {
  return GoRouter(
    initialLocation: '/home',
    routes: [
      GoRoute(path: '/home', builder: (context, state) => const Scaffold(body: Text('home'))),
      GoRoute(
        path: '/notifications',
        builder: (context, state) => const Scaffold(body: Text('notifications screen')),
      ),
    ],
  );
}

ProviderContainer makeContainer({MessagingFacade? facade, FakePushApi? api}) {
  final container = ProviderContainer(
    overrides: [
      if (facade != null) messagingFacadeProvider.overrideWithValue(facade),
      if (api != null) pushApiProvider.overrideWithValue(api),
    ],
  );
  addTearDown(container.dispose);
  return container;
}

Future<void> pumpHost(
  WidgetTester tester, {
  required FakeMessagingFacade facade,
  FakePushApi? api,
  GoRouter? router,
  SessionManager? session,
  Map<String, Object> prefsValues = const {},
}) async {
  SharedPreferences.setMockInitialValues(prefsValues);
  final prefs = await SharedPreferences.getInstance();
  final resolvedRouter = router ?? makeRouter();
  addTearDown(resolvedRouter.dispose);
  addTearDown(facade.dispose);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        messagingFacadeProvider.overrideWithValue(facade),
        pushApiProvider.overrideWithValue(api ?? FakePushApi()),
        routerProvider.overrideWithValue(resolvedRouter),
        if (session != null) sessionManagerProvider.overrideWithValue(session),
      ],
      child: MaterialApp.router(
        routerConfig: resolvedRouter,
        builder: (context, child) => PushHost(child: child),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// PushService: registration lifecycle
// ---------------------------------------------------------------------------

void main() {
  test('uses the channel id the backend sends to', () {
    // Must match ANDROID_NOTIFICATION_CHANNEL_ID in firebase-push.provider.ts.
    expect(PushService.channelId, 'loyalty_updates');
  });

  group('PushService.register', () {
    test('registers the token with the API when permission is granted', () async {
      final facade = FakeMessagingFacade();
      final api = FakePushApi();
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await container.read(registerRun.future);

      expect(api.registers, hasLength(1));
      expect(api.registers.single.token, 'device-token');
      expect(api.registers.single.platform, PushService.platform);
    });

    test('skips registration when the user denies the permission', () async {
      final facade = FakeMessagingFacade()..permissionGranted = false;
      final api = FakePushApi();
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await container.read(registerRun.future);

      expect(api.registers, isEmpty);
    });

    test('swallows FCM errors so sign-in is never broken', () async {
      final facade = FakeMessagingFacade()..throwOnToken = true;
      final api = FakePushApi();
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await expectLater(container.read(registerRun.future), completes);
      expect(api.registers, isEmpty);
    });

    test('a push API failure never reaches the caller', () async {
      final facade = FakeMessagingFacade();
      final api = FakePushApi()..fail = true;
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await expectLater(container.read(registerRun.future), completes);
      expect(api.registers, isEmpty);
    });

    test('does nothing when push is not configured', () async {
      // No facade override: without the FCM dart-defines the default provider
      // yields null and no Firebase API may be touched.
      final api = FakePushApi();
      final container = makeContainer(api: api);

      await container.read(registerRun.future);

      expect(api.registers, isEmpty);
    });
  });

  group('PushService.unregister', () {
    test('removes the token from the API and drops it locally', () async {
      final facade = FakeMessagingFacade();
      final api = FakePushApi();
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await container.read(unregisterRun.future);

      expect(api.unregisters, ['device-token']);
      expect(facade.tokenDeleted, isTrue);
    });

    test('swallows failures (logout must not break)', () async {
      final facade = FakeMessagingFacade()..throwOnToken = true;
      final api = FakePushApi();
      final container = makeContainer(facade: facade, api: api);
      addTearDown(facade.dispose);

      await expectLater(container.read(unregisterRun.future), completes);
      expect(api.unregisters, isEmpty);
    });
  });

  // -------------------------------------------------------------------------
  // PushHost: message handling across app states
  // -------------------------------------------------------------------------

  testWidgets('creates the Android channel with a localized name', (tester) async {
    final facade = FakeMessagingFacade();
    await pumpHost(tester, facade: facade, prefsValues: {'app.locale': 'om'});

    await tester.pump();

    expect(facade.channelsCreated, isNotEmpty);
    final channel = facade.channelsCreated.first;
    expect(channel.id, PushService.channelId);
    // The name comes from the om ARB file — the channel follows app language.
    final expected = await AppLocalizations.delegate.load(const Locale('om'));
    expect(channel.name, expected.notificationsTitle);
  });

  testWidgets('keeps rendering when channel creation fails', (tester) async {
    final facade = FakeMessagingFacade()..throwOnChannel = true;
    await pumpHost(tester, facade: facade);

    await tester.pump();

    expect(find.text('home'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('foreground message shows an in-app banner that auto-dismisses',
      (tester) async {
    final facade = FakeMessagingFacade();
    await pumpHost(tester, facade: facade);

    facade.messageController.add(notificationMessage(title: 'Coins earned', body: '+30 coins'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.text('Coins earned'), findsOneWidget);
    expect(find.text('+30 coins'), findsOneWidget);

    // Auto-dismiss after the banner timeout (plus the fade-out transition).
    await tester.pump(const Duration(seconds: 7));
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('Coins earned'), findsNothing);
  });

  testWidgets('tapping the banner opens the notification list', (tester) async {
    final facade = FakeMessagingFacade();
    await pumpHost(tester, facade: facade);

    facade.messageController.add(notificationMessage(title: 'Coins earned'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    await tester.tap(find.text('Coins earned'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('notifications screen'), findsOneWidget);
    // Banner is dismissed, so no stale timer keeps running.
    expect(find.text('Coins earned'), findsNothing);
  });

  testWidgets('background tap (onMessageOpenedApp) opens the notification list',
      (tester) async {
    final facade = FakeMessagingFacade();
    await pumpHost(tester, facade: facade);

    facade.openedController.add(notificationMessage());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('notifications screen'), findsOneWidget);
  });

  testWidgets('terminated-state launch message opens the notification list', (tester) async {
    final facade = FakeMessagingFacade()..initialMessage = notificationMessage();
    await pumpHost(tester, facade: facade);

    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('notifications screen'), findsOneWidget);
  });

  testWidgets('launch without a message stays on the home screen', (tester) async {
    final facade = FakeMessagingFacade();
    await pumpHost(tester, facade: facade);

    await tester.pump();

    expect(find.text('home'), findsOneWidget);
  });

  testWidgets('token refresh re-registers while a session exists', (tester) async {
    final facade = FakeMessagingFacade();
    final api = FakePushApi();
    final session = SessionManager(InMemoryTokenStorage())..refreshToken = 'refresh-token';
    await pumpHost(tester, facade: facade, api: api, session: session);

    facade.tokenController.add('rotated-token');
    await tester.pump();
    await tester.pump();

    expect(api.registers.map((r) => r.token), contains('rotated-token'));
  });

  testWidgets('token refresh is ignored while signed out', (tester) async {
    final facade = FakeMessagingFacade();
    final api = FakePushApi();
    await pumpHost(tester, facade: facade, api: api);

    facade.tokenController.add('rotated-token');
    await tester.pump();
    await tester.pump();

    expect(api.registers, isEmpty);
  });

  testWidgets('renders without push configuration (no FCM dart-defines)', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final api = FakePushApi();
    final router = makeRouter();
    addTearDown(router.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          pushApiProvider.overrideWithValue(api),
          routerProvider.overrideWithValue(router),
        ],
        child: MaterialApp.router(
          routerConfig: router,
          builder: (context, child) => PushHost(child: child),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('home'), findsOneWidget);
    expect(api.registers, isEmpty);
    expect(tester.takeException(), isNull);
  });
}
