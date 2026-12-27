import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/features/discover/application/discover_controller.dart';
import 'package:loyalty/features/discover/data/business_repository.dart';
import 'package:loyalty/features/discover/domain/business.dart';
import 'package:loyalty/features/discover/presentation/business_detail_screen.dart';
import 'package:loyalty/features/discover/presentation/business_format.dart';
import 'package:loyalty/features/discover/presentation/discover_screen.dart';
import 'package:loyalty/features/wallet/application/wallets_controller.dart';
import 'package:loyalty/features/wallet/data/wallet_repository.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

class _ListCall {
  const _ListCall({
    this.search,
    this.category,
    this.joined,
    this.affordable,
    this.sortBy,
    this.sortDir,
    this.cursor,
    this.limit = 20,
  });

  final String? search;
  final String? category;
  final bool? joined;
  final bool? affordable;
  final String? sortBy;
  final String? sortDir;
  final String? cursor;
  final int limit;
}

class _FakeBusinessApi extends BusinessApi {
  _FakeBusinessApi() : super(Dio());

  final List<_ListCall> calls = [];
  Future<BusinessPage> Function(_ListCall call)? onList;
  Future<List<BusinessCategory>> Function()? onCategories;
  List<Service> servicesResult = const [];

  @override
  Future<BusinessPage> list({
    String? search,
    String? category,
    bool? joined,
    bool? affordable,
    String? sortBy,
    String? sortDir,
    String? cursor,
    int limit = 20,
  }) {
    final call = _ListCall(
      search: search,
      category: category,
      joined: joined,
      affordable: affordable,
      sortBy: sortBy,
      sortDir: sortDir,
      cursor: cursor,
      limit: limit,
    );
    calls.add(call);
    final handler = onList;
    if (handler != null) return handler(call);
    return Future.value(const BusinessPage([], null));
  }

  @override
  Future<List<BusinessCategory>> categories() async {
    final handler = onCategories;
    if (handler != null) return handler();
    return const [];
  }

  @override
  Future<List<Service>> services(String businessId) async => servicesResult;
}

class _RecordingAdapter implements HttpClientAdapter {
  RequestOptions? lastOptions;
  Object? body = const {};

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    lastOptions = options;
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

class _FakeWalletsController extends WalletsController {
  _FakeWalletsController(this.wallets);

  final List<Wallet> wallets;

  @override
  Future<WalletSnapshot> build() async =>
      WalletSnapshot(wallets, fromCache: false);
}

Business _business({
  required String id,
  required String name,
  String category = 'cafe',
  String? city = 'Addis Ababa',
  int price = 10,
  CoinRule? coinRule,
  List<Service>? services,
}) {
  return Business(
    id: id,
    name: name,
    status: 'ACTIVE',
    category: category,
    city: city,
    coinRule: coinRule ??
        const CoinRule(
          etbPerCoin: 100,
          bonusMultiplier: 1,
          dailyLimitPerCustomer: 0,
          joinBonusCoins: 5,
        ),
    services: services ??
        [
          Service(
            id: '$id-s1',
            businessId: id,
            name: 'Buna',
            priceCoins: price,
            stock: 5,
          ),
        ],
  );
}

Map<String, dynamic> _businessJson() => {
      'id': 'b1',
      'name': 'Cafe X',
      'logoUrl': null,
      'category': 'cafe',
      'description': 'Nice place',
      'address': 'Bole',
      'city': 'Addis Ababa',
      'coinRule': {
        'etbPerCoin': '100',
        'bonusMultiplier': '1.5',
        'minPurchaseEtb': '50',
        'dailyLimitPerCustomer': 3,
        'maxCoinsPerTransaction': 2,
        'maxWalletBalance': 500,
        'joinBonusCoins': 10,
        'redeemActivationCoins': 100,
        'coinExpiryDays': 30,
      },
      'services': [
        {
          'id': 's1',
          'businessId': 'b1',
          'name': 'Buna',
          'description': 'Coffee',
          'priceCoins': 15,
          'stock': 5,
          'imageUrl': null,
        },
      ],
    };

Widget _app(
  Widget home, {
  _FakeBusinessApi? api,
  List<Wallet> wallets = const [],
}) {
  return ProviderScope(
    key: UniqueKey(),
    overrides: [
      businessRepositoryProvider
          .overrideWithValue(BusinessRepository(api ?? _FakeBusinessApi())),
      walletsControllerProvider
          .overrideWith(() => _FakeWalletsController(wallets)),
    ],
    child: MaterialApp(
      locale: const Locale('en'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: home,
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Business model', () {
    test('parses public discovery payload with coin rule and services', () {
      final business = Business.fromJson(_businessJson());

      expect(business.status, 'ACTIVE');
      expect(business.categorySlug, 'cafe');
      expect(business.coinRule, isNotNull);
      expect(business.coinRule!.etbPerCoin, 100);
      expect(business.coinRule!.bonusMultiplier, 1.5);
      expect(business.coinRule!.minPurchaseEtb, 50);
      expect(business.coinRule!.dailyLimitPerCustomer, 3);
      expect(business.coinRule!.maxCoinsPerTransaction, 2);
      expect(business.coinRule!.maxWalletBalance, 500);
      expect(business.coinRule!.joinBonusCoins, 10);
      expect(business.coinRule!.redeemActivationCoins, 100);
      expect(business.coinRule!.coinExpiryDays, 30);
      expect(business.services.single.name, 'Buna');
      expect(business.services.single.priceCoins, 15);
    });

    test('normalizes legacy category variants and keeps backward defaults', () {
      expect(
        const Business(id: 'b', name: 'B', status: 'ACTIVE', category: 'Café')
            .categorySlug,
        'cafe',
      );
      expect(
        const Business(id: 'b', name: 'B', status: 'ACTIVE', category: 'Coffee')
            .categorySlug,
        'cafe',
      );
      expect(
        const Business(id: 'b', name: 'B', status: 'ACTIVE', category: 'Store')
            .categorySlug,
        'shop',
      );
      expect(
        const Business(id: 'b', name: 'B', status: 'ACTIVE', category: 'Weird')
            .categorySlug,
        'other',
      );
      final legacy = Business.fromJson({'id': 'b', 'name': 'Legacy'});
      expect(legacy.status, 'ACTIVE');
      expect(legacy.coinRule, isNull);
      expect(legacy.services, isEmpty);
    });
  });

  group('coin rule formatting', () {
    test('explains every rule field in plain language', () async {
      final l10n = await AppLocalizations.delegate.load(const Locale('en'));
      const rule = CoinRule(
        etbPerCoin: 125,
        bonusMultiplier: 1.5,
        minPurchaseEtb: 50,
        dailyLimitPerCustomer: 3,
        maxCoinsPerTransaction: 2,
        maxWalletBalance: 500,
        joinBonusCoins: 10,
        redeemActivationCoins: 100,
        coinExpiryDays: 30,
      );

      expect(coinRuleLines(l10n, rule), [
        '1 coin for every 125 ETB spent',
        'Bonus multiplier: 1.5x',
        'Minimum purchase: 50 ETB',
        'Daily limit: 3 coins',
        'Maximum per transaction: 2 coins',
        'Maximum wallet balance: 500 coins',
        'Join bonus: 10 coins',
        'Redeem unlocks at 100 coins',
        'Coins expire after 30 days',
      ]);

      const emptyRule = CoinRule(
        etbPerCoin: 100,
        bonusMultiplier: 1,
        dailyLimitPerCustomer: 0,
        joinBonusCoins: 0,
      );
      expect(coinRuleLines(l10n, emptyRule), containsAll([
        'No minimum purchase',
        'No daily limit',
        'No per-transaction limit',
        'No join bonus',
        'No redeem minimum',
        'Coins never expire',
      ]));
      expect(
        discoverServicesSummary(l10n, _business(id: 'b', name: 'B', price: 40)),
        'From 40 coins',
      );
    });
  });

  group('BusinessApi', () {
    test('sends every discovery filter/sort/cursor query parameter', () async {
      final adapter = _RecordingAdapter()
        ..body = {
          'data': [_businessJson()],
          'nextCursor': 'next-page',
        };
      final dio = Dio(BaseOptions(baseUrl: 'http://localhost'))
        ..httpClientAdapter = adapter;
      final api = BusinessApi(dio);

      final page = await api.list(
        search: 'cafe',
        category: 'cafe',
        joined: true,
        affordable: true,
        sortBy: 'servicePrice',
        sortDir: 'desc',
        cursor: 'cursor-1',
        limit: 10,
      );

      expect(adapter.lastOptions!.path, '/api/v1/client/businesses');
      expect(adapter.lastOptions!.queryParameters, {
        'limit': 10,
        'search': 'cafe',
        'category': 'cafe',
        'joined': true,
        'affordable': true,
        'sortBy': 'servicePrice',
        'sortDir': 'desc',
        'cursor': 'cursor-1',
      });
      expect(page.nextCursor, 'next-page');
      expect(page.items.single.coinRule!.redeemActivationCoins, 100);
      expect(page.items.single.services.single.priceCoins, 15);
    });

    test('loads canonical categories', () async {
      final adapter = _RecordingAdapter()
        ..body = [
          {'key': 'hotel', 'businessCount': 2},
          {'key': 'cafe', 'businessCount': 1},
        ];
      final dio = Dio(BaseOptions(baseUrl: 'http://localhost'))
        ..httpClientAdapter = adapter;
      final api = BusinessApi(dio);

      final categories = await api.categories();

      expect(adapter.lastOptions!.path, '/api/v1/client/businesses/categories');
      expect(categories.map((c) => c.key), ['hotel', 'cafe']);
      expect(categories.first.businessCount, 2);
    });
  });

  group('DiscoverController', () {
    test('sends the active query to the server when filters change', () async {
      final api = _FakeBusinessApi();
      api.onList = (call) async =>
          BusinessPage([_business(id: 'b1', name: 'Cafe One')], null);
      final container = ProviderContainer(
        overrides: [
          businessRepositoryProvider
              .overrideWithValue(BusinessRepository(api)),
        ],
      );
      addTearDown(container.dispose);

      final initial = await container.read(discoverControllerProvider.future);
      expect(initial.items.single.name, 'Cafe One');
      expect(api.calls.last.search, isNull);
      expect(api.calls.last.category, isNull);
      expect(api.calls.last.joined, isNull);
      expect(api.calls.last.affordable, isNull);
      expect(api.calls.last.sortBy, 'name');
      expect(api.calls.last.sortDir, 'asc');

      final query = container.read(discoverQueryProvider.notifier);
      query.setSearch('  cafe ');
      query.setCategory('cafe');
      query.setJoined(true);
      query.setAffordable(true);
      query.setSort(DiscoverSort.servicePrice, sortDir: 'desc');

      await Future<void>.delayed(Duration.zero);
      await container.read(discoverControllerProvider.future);

      final call = api.calls.last;
      expect(call.search, 'cafe');
      expect(call.category, 'cafe');
      expect(call.joined, isTrue);
      expect(call.affordable, isTrue);
      expect(call.sortBy, 'servicePrice');
      expect(call.sortDir, 'desc');

      query.clearAll();
      await Future<void>.delayed(Duration.zero);
      await container.read(discoverControllerProvider.future);
      expect(api.calls.last.search, isNull);
      expect(api.calls.last.category, isNull);
      expect(api.calls.last.joined, isNull);
      expect(api.calls.last.affordable, isNull);
      expect(api.calls.last.sortBy, 'name');
      expect(api.calls.last.sortDir, 'asc');
    });

    test('loads the next cursor page and appends results', () async {
      final api = _FakeBusinessApi();
      api.onList = (call) async {
        if (call.cursor == null) {
          return BusinessPage(
            [
              _business(id: 'b1', name: 'First'),
              _business(id: 'b2', name: 'Second'),
            ],
            'cursor-2',
          );
        }
        return BusinessPage([_business(id: 'b3', name: 'Third')], null);
      };
      final container = ProviderContainer(
        overrides: [
          businessRepositoryProvider
              .overrideWithValue(BusinessRepository(api)),
        ],
      );
      addTearDown(container.dispose);

      final initial = await container.read(discoverControllerProvider.future);
      expect(initial.items.map((b) => b.id), ['b1', 'b2']);
      expect(initial.hasMore, isTrue);

      await container.read(discoverControllerProvider.notifier).loadMore();

      final state = container.read(discoverControllerProvider).value!;
      expect(state.items.map((b) => b.id), ['b1', 'b2', 'b3']);
      expect(state.nextCursor, isNull);
      expect(state.loadingMore, isFalse);
      expect(api.calls.last.cursor, 'cursor-2');
    });

    test('keeps existing items and exposes load-more errors', () async {
      final api = _FakeBusinessApi();
      api.onList = (call) async {
        if (call.cursor == null) {
          return BusinessPage(
            [_business(id: 'b1', name: 'First')],
            'cursor-2',
          );
        }
        throw ApiException(message: 'Offline');
      };
      final container = ProviderContainer(
        overrides: [
          businessRepositoryProvider
              .overrideWithValue(BusinessRepository(api)),
        ],
      );
      addTearDown(container.dispose);

      await container.read(discoverControllerProvider.future);
      await container.read(discoverControllerProvider.notifier).loadMore();

      final state = container.read(discoverControllerProvider).value!;
      expect(state.items.map((b) => b.id), ['b1']);
      expect(state.loadMoreError, isA<ApiException>());
      expect(state.loadingMore, isFalse);
      expect(state.hasMore, isTrue);
    });

    test('loads categories from the repository', () async {
      final api = _FakeBusinessApi();
      api.onCategories = () async => const [
            BusinessCategory(key: 'hotel', businessCount: 2),
          ];
      final container = ProviderContainer(
        overrides: [
          businessRepositoryProvider
              .overrideWithValue(BusinessRepository(api)),
        ],
      );
      addTearDown(container.dispose);

      final categories =
          await container.read(discoverCategoriesProvider.future);
      expect(categories.single.key, 'hotel');
      expect(categories.single.businessCount, 2);
    });
  });

  group('DiscoverScreen', () {
    testWidgets('shows server businesses with rule summary, service price and joined badge',
        (tester) async {
      final api = _FakeBusinessApi()
        ..onCategories = (() async => const [
              BusinessCategory(key: 'cafe', businessCount: 1),
              BusinessCategory(key: 'hotel', businessCount: 0),
            ])
        ..onList = ((call) async => BusinessPage([
              _business(
                id: 'b1',
                name: 'Cafe X',
                services: [
                  Service(
                    id: 's1',
                    businessId: 'b1',
                    name: 'Buna',
                    priceCoins: 25,
                  ),
                  Service(
                    id: 's2',
                    businessId: 'b1',
                    name: 'Cake',
                    priceCoins: 15,
                  ),
                ],
              ),
            ], null));

      await tester.pumpWidget(
        _app(
          const DiscoverScreen(),
          api: api,
          wallets: const [
            Wallet(
              businessId: 'b1',
              businessName: 'Cafe X',
              balance: 40,
              joinedAt: '2026-01-01T00:00:00.000Z',
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Cafe X'), findsOneWidget);
      expect(find.textContaining('100 ETB per coin'), findsOneWidget);
      expect(find.text('From 15 coins'), findsOneWidget);
      expect(find.text('Joined'), findsOneWidget);
      expect(find.widgetWithText(ChoiceChip, 'Cafés'), findsOneWidget);
      expect(find.widgetWithText(ChoiceChip, 'Hotels'), findsOneWidget);
    });

    testWidgets('category chips filter on the server and Clear resets them',
        (tester) async {
      final api = _FakeBusinessApi();
      api.onCategories = () async => const [
            BusinessCategory(key: 'cafe'),
            BusinessCategory(key: 'hotel'),
          ];
      api.onList = (call) async {
        final all = [
          _business(id: 'h1', name: 'Hotel H', category: 'hotel'),
          _business(id: 'c1', name: 'Cafe C', category: 'cafe'),
        ];
        return BusinessPage(
          call.category == 'cafe'
              ? all.where((b) => b.category == call.category).toList()
              : all,
          null,
        );
      };

      await tester.pumpWidget(_app(const DiscoverScreen(), api: api));
      await tester.pumpAndSettle();
      expect(find.text('Hotel H'), findsOneWidget);
      expect(find.text('Cafe C'), findsOneWidget);

      await tester.tap(find.widgetWithText(ChoiceChip, 'Cafés'));
      await tester.pumpAndSettle();
      expect(api.calls.last.category, 'cafe');
      expect(find.text('Hotel H'), findsNothing);
      expect(find.text('Cafe C'), findsOneWidget);

      await tester.tap(find.widgetWithText(TextButton, 'Clear'));
      await tester.pumpAndSettle();
      expect(api.calls.last.category, isNull);
      expect(find.text('Hotel H'), findsOneWidget);
    });

    testWidgets('filter/sort sheet applies joined, affordable, sort and clear',
        (tester) async {
      tester.view.physicalSize = const Size(1000, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = _FakeBusinessApi()
        ..onCategories = (() async => const [BusinessCategory(key: 'cafe')])
        ..onList = ((call) async => BusinessPage([
              _business(id: 'b1', name: 'Cafe X'),
            ], null));

      await tester.pumpWidget(_app(const DiscoverScreen(), api: api));
      await tester.pumpAndSettle();

      await tester.tap(find.byTooltip('Filter & sort'));
      await tester.pumpAndSettle();
      expect(find.text('Joined status'), findsOneWidget);

      await tester.tap(find.widgetWithText(ChoiceChip, 'Joined'));
      await tester.pumpAndSettle();
      expect(api.calls.last.joined, isTrue);

      await tester.tap(find.text('Affordable with my balance'));
      await tester.pumpAndSettle();
      expect(api.calls.last.affordable, isTrue);

      await tester.tap(find.widgetWithText(ChoiceChip, 'Service price'));
      await tester.pumpAndSettle();
      expect(api.calls.last.sortBy, 'servicePrice');

      await tester.tap(find.widgetWithText(ChoiceChip, 'High to low'));
      await tester.pumpAndSettle();
      expect(api.calls.last.sortDir, 'desc');

      await tester.tap(find.widgetWithText(OutlinedButton, 'Clear filters'));
      await tester.pumpAndSettle();
      expect(api.calls.last.joined, isNull);
      expect(api.calls.last.affordable, isNull);
      expect(api.calls.last.sortBy, 'name');
      expect(api.calls.last.sortDir, 'asc');

      await tester.tap(find.widgetWithText(FilledButton, 'Show results'));
      await tester.pumpAndSettle();
      expect(find.text('Joined status'), findsNothing);
    });

    testWidgets('shows empty state, error retry and load-more footer',
        (tester) async {
      final emptyApi = _FakeBusinessApi()
        ..onList = ((call) async => const BusinessPage([], null));
      await tester.pumpWidget(_app(const DiscoverScreen(), api: emptyApi));
      await tester.pumpAndSettle();
      expect(find.text('No businesses found'), findsOneWidget);

      final retryApi = _FakeBusinessApi();
      var fail = true;
      retryApi.onList = (call) async {
        if (fail) throw ApiException(statusCode: 500, message: 'Server exploded');
        return BusinessPage(
          [
            _business(id: 'b1', name: 'First'),
            _business(id: 'b2', name: 'Second'),
          ],
          'next-page',
        );
      };
      await tester.pumpWidget(_app(const DiscoverScreen(), api: retryApi));
      await tester.pumpAndSettle();
      expect(find.text('Server exploded'), findsOneWidget);

      fail = false;
      retryApi.onList = (call) async {
        if (call.cursor == 'next-page') {
          return BusinessPage([_business(id: 'b3', name: 'Third')], null);
        }
        return BusinessPage(
          [
            _business(id: 'b1', name: 'First'),
            _business(id: 'b2', name: 'Second'),
          ],
          'next-page',
        );
      };
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(find.text('First'), findsOneWidget);
      expect(find.text('Second'), findsOneWidget);

      await tester.tap(find.text('Load more'));
      await tester.pumpAndSettle();
      expect(find.text('Third'), findsOneWidget);
      expect(retryApi.calls.last.cursor, 'next-page');
      expect(find.text('Load more'), findsNothing);
    });
  });

  testWidgets('BusinessDetailScreen explains coin rule and service prices',
      (tester) async {
    tester.view.physicalSize = const Size(1000, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _FakeBusinessApi()
      ..servicesResult = [
        Service(
          id: 's1',
          businessId: 'b1',
          name: 'Buna',
          priceCoins: 15,
          stock: 5,
        ),
      ];
    final business = _business(
      id: 'b1',
      name: 'Cafe X',
      coinRule: const CoinRule(
        etbPerCoin: 125,
        bonusMultiplier: 1.5,
        minPurchaseEtb: 50,
        dailyLimitPerCustomer: 3,
        maxCoinsPerTransaction: 2,
        maxWalletBalance: 500,
        joinBonusCoins: 10,
        redeemActivationCoins: 100,
        coinExpiryDays: 30,
      ),
    );

    await tester.pumpWidget(
      _app(
        BusinessDetailScreen(businessId: 'b1', business: business),
        api: api,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Coin rules'), findsOneWidget);
    expect(find.text('1 coin for every 125 ETB spent'), findsOneWidget);
    expect(find.text('Bonus multiplier: 1.5x'), findsOneWidget);
    expect(find.text('Minimum purchase: 50 ETB'), findsOneWidget);
    expect(find.text('Daily limit: 3 coins'), findsOneWidget);
    expect(find.text('Maximum per transaction: 2 coins'), findsOneWidget);
    expect(find.text('Maximum wallet balance: 500 coins'), findsOneWidget);
    expect(find.text('Join bonus: 10 coins'), findsOneWidget);
    expect(find.text('Redeem unlocks at 100 coins'), findsOneWidget);
    expect(find.text('Coins expire after 30 days'), findsOneWidget);
    expect(find.text('Buna'), findsOneWidget);
    expect(find.text('15 coins'), findsOneWidget);
  });
}
