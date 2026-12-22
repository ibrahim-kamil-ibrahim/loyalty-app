import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/staff/application/staff_controllers.dart';
import 'package:loyalty/features/staff/data/staff_repository.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeStaffRepository extends StaffRepository {
  _FakeStaffRepository(SharedPreferences prefs, {this.failure, this.activatedNow = false})
      : super(StaffApi(Dio()), prefs);

  final ApiException? failure;
  final bool activatedNow;
  final List<String> syncedKeys = [];

  @override
  Future<EarnResult> earn({
    String? clientToken,
    String? phone,
    String? customerCode,
    required String amountEtb,
    required String idempotencyKey,
  }) async {
    if (failure != null) throw failure!;
    syncedKeys.add(idempotencyKey);
    return EarnResult(
      transactionId: 'tx-$idempotencyKey',
      coins: 10,
      amountEtb: amountEtb,
      balanceAfter: 10,
      activatedNow: activatedNow,
    );
  }
}

Future<SharedPreferences> _prefs() async {
  SharedPreferences.setMockInitialValues({});
  return SharedPreferences.getInstance();
}

/// Builds a container with the connectivity stream kept alive for the test.
ProviderContainer _container(SharedPreferences prefs, StaffRepository repository) {
  final container = ProviderContainer(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      staffRepositoryProvider.overrideWithValue(repository),
      // No connectivity plugin in tests: pretend to be online.
      onlineProvider.overrideWith((ref) => Stream.value(true)),
    ],
  );
  addTearDown(container.dispose);
  container.listen(onlineProvider, (_, _) {});
  return container;
}

/// Lets the connectivity stream emit.
Future<void> _settle(ProviderContainer container) async {
  await pumpEventQueue();
  expect(container.read(onlineProvider).value, isTrue);
}

/// Syntactically valid JWT so the local payload decode works.
String _fakeClientToken({String clientId = 'client-1'}) {
  final payload = base64Url.encode(
    '{"sub":"$clientId"}'.codeUnits,
  );
  return 'eyJhbGciOiJIUzI1NiJ9.$payload.signature';
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('queues an earn, then syncs it and empties the queue', () async {
    final prefs = await _prefs();
    final repository = _FakeStaffRepository(prefs);
    final container = _container(prefs, repository);
    await _settle(container);

    final notifier = container.read(pendingSyncControllerProvider.notifier);
    await notifier.enqueue(clientToken: _fakeClientToken(), amountEtb: '500.00');

    expect(container.read(pendingSyncControllerProvider), hasLength(1));
    expect(container.read(pendingSyncControllerProvider).single.amountEtb, '500.00');
    expect(container.read(pendingSyncControllerProvider).single.clientId, 'client-1');

    await notifier.sync();

    expect(container.read(pendingSyncControllerProvider), isEmpty);
    expect(repository.syncedKeys, hasLength(1));
    expect(prefs.getString(PrefKeys.pendingEarns), '[]');
  });

  test('keeps the item when the sync fails without internet', () async {
    final prefs = await _prefs();
    final repository = _FakeStaffRepository(
      prefs,
      failure: ApiException(code: 'NETWORK', message: 'Network error'),
    );
    final container = _container(prefs, repository);
    await _settle(container);

    final notifier = container.read(pendingSyncControllerProvider.notifier);
    await notifier.enqueue(clientToken: _fakeClientToken(), amountEtb: '100.00');
    await notifier.sync();

    // Still queued: the next reconnect retries with the same idempotency key.
    expect(container.read(pendingSyncControllerProvider), hasLength(1));
  });

  test('surfaces a server-rejected item with its reason (not silently dropped)', () async {
    final prefs = await _prefs();
    final repository = _FakeStaffRepository(
      prefs,
      failure: ApiException(statusCode: 422, code: 'EARN_WALLET_FULL', message: 'wallet full'),
    );
    final container = _container(prefs, repository);
    await _settle(container);

    final notifier = container.read(pendingSyncControllerProvider.notifier);
    await notifier.enqueue(clientToken: _fakeClientToken(), amountEtb: '100.00');
    await notifier.sync();

    // Out of the pending queue ...
    expect(container.read(pendingSyncControllerProvider), isEmpty);
    // ... but visible to staff with the reason, and persisted.
    final rejected = container.read(rejectedEarnControllerProvider);
    expect(rejected, hasLength(1));
    expect(rejected.single.amountEtb, '100.00');
    expect(rejected.single.code, 'EARN_WALLET_FULL');
    expect(rejected.single.clientId, 'client-1');
    expect(prefs.getString(PrefKeys.rejectedEarns), isNotNull);
  });

  test('acknowledging a rejected earn removes it from the list', () async {
    final prefs = await _prefs();
    final repository = _FakeStaffRepository(
      prefs,
      failure: ApiException(statusCode: 422, code: 'DAILY_LIMIT_REACHED', message: 'limit'),
    );
    final container = _container(prefs, repository);
    await _settle(container);

    await container
        .read(pendingSyncControllerProvider.notifier)
        .enqueue(clientToken: _fakeClientToken(), amountEtb: '100.00');
    await container.read(pendingSyncControllerProvider.notifier).sync();

    final rejected = container.read(rejectedEarnControllerProvider);
    expect(rejected, hasLength(1));

    await container
        .read(rejectedEarnControllerProvider.notifier)
        .acknowledge(rejected.single.idempotencyKey);
    expect(container.read(rejectedEarnControllerProvider), isEmpty);
    expect(prefs.getString(PrefKeys.rejectedEarns), '[]');
  });

  test('the rejected list survives an app restart', () async {
    final prefs = await _prefs();
    final first = _container(
      prefs,
      _FakeStaffRepository(
        prefs,
        failure: ApiException(statusCode: 422, code: 'EARN_WALLET_FULL', message: 'full'),
      ),
    );
    await _settle(first);
    await first
        .read(pendingSyncControllerProvider.notifier)
        .enqueue(clientToken: _fakeClientToken(), amountEtb: '250.00');
    await first.read(pendingSyncControllerProvider.notifier).sync();

    // New container = fresh app process reading the same shared prefs.
    final second = _container(prefs, _FakeStaffRepository(prefs));
    await _settle(second);

    expect(second.read(rejectedEarnControllerProvider), hasLength(1));
    expect(second.read(rejectedEarnControllerProvider).single.amountEtb, '250.00');
  });

  test('the queue survives an app restart', () async {
    final prefs = await _prefs();
    final first = _container(prefs, _FakeStaffRepository(prefs));
    await _settle(first);
    await first.read(pendingSyncControllerProvider.notifier).enqueue(
          clientToken: _fakeClientToken(),
          amountEtb: '250.00',
        );

    // New container = fresh app process reading the same shared prefs.
    final second = _container(prefs, _FakeStaffRepository(prefs));
    await _settle(second);

    expect(second.read(pendingSyncControllerProvider), hasLength(1));
    expect(second.read(pendingSyncControllerProvider).single.amountEtb, '250.00');
  });

  test('records an unlocked notice when a synced offline earn activates the wallet', () async {
    final prefs = await _prefs();
    final repository = _FakeStaffRepository(prefs, activatedNow: true);
    final container = _container(prefs, repository);
    await _settle(container);

    final notifier = container.read(pendingSyncControllerProvider.notifier);
    await notifier.enqueue(clientToken: _fakeClientToken(), amountEtb: '400.00');
    await notifier.sync();

    expect(container.read(pendingSyncControllerProvider), isEmpty);
    final unlocked = container.read(unlockedEarnControllerProvider);
    expect(unlocked, hasLength(1));
    expect(unlocked.single.amountEtb, '400.00');

    await container
        .read(unlockedEarnControllerProvider.notifier)
        .acknowledge(unlocked.single.idempotencyKey);
    expect(container.read(unlockedEarnControllerProvider), isEmpty);
  });
}
