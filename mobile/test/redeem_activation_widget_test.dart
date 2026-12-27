import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/application/auth_controller.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/discover/data/business_repository.dart';
import 'package:loyalty/features/discover/domain/business.dart';
import 'package:loyalty/features/discover/presentation/business_detail_screen.dart';
import 'package:loyalty/features/home/presentation/home_screen.dart';
import 'package:loyalty/features/staff/application/staff_controllers.dart';
import 'package:loyalty/features/staff/data/staff_repository.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';
import 'package:loyalty/features/staff/presentation/redemption_confirm_screen.dart';
import 'package:loyalty/features/wallet/data/wallet_repository.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeWalletApi extends WalletApi {
  _FakeWalletApi(this.items) : super(Dio());
  final List<Wallet> items;

  @override
  Future<List<Wallet>> wallets() async => items;
}

class _FakeBusinessApi extends BusinessApi {
  _FakeBusinessApi(this.items) : super(Dio());
  final List<Service> items;

  @override
  Future<List<Service>> services(String businessId) async => items;
}

class _FakeStaffApi extends StaffApi {
  _FakeStaffApi(this.lookupResult) : super(Dio());
  final RedemptionLookup lookupResult;

  @override
  Future<RedemptionLookup> lookup(String code) async => lookupResult;
}

class _FakeAuthController extends AuthController {
  @override
  Future<AppUser?> build() async => const AppUser(
        id: 'u1',
        role: UserRole.client,
        phone: '+251911000000',
        status: 'ACTIVE',
        language: 'EN',
      );
}

Widget _harness({
  required SharedPreferences prefs,
  required List<Wallet> wallets,
  List<Service> services = const [],
  RedemptionLookup? lookup,
  required Widget child,
}) {
  return ProviderScope(
    key: UniqueKey(),
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      authControllerProvider.overrideWith(_FakeAuthController.new),
      walletRepositoryProvider.overrideWithValue(WalletRepository(_FakeWalletApi(wallets), prefs)),
      businessRepositoryProvider.overrideWithValue(BusinessRepository(_FakeBusinessApi(services))),
      onlineProvider.overrideWith((ref) => Stream.value(true)),
      if (lookup != null)
        staffRepositoryProvider.overrideWithValue(StaffRepository(_FakeStaffApi(lookup), prefs)),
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
      home: child,
    ),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('HomeScreen shows progress bar when locked and Active badge when unlocked',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();

    await tester.pumpWidget(
      _harness(
        prefs: prefs,
        wallets: const [
          Wallet(
            businessId: 'b1',
            businessName: 'Cafe Locked',
            balance: 120,
            joinedAt: '2026-12-10T00:00:00.000Z',
            activated: false,
            threshold: 200,
            coinsToActivate: 80,
          ),
          Wallet(
            businessId: 'b2',
            businessName: 'Cafe Active',
            balance: 250,
            joinedAt: '2026-12-10T00:00:00.000Z',
            activated: true,
            threshold: 200,
            coinsToActivate: 0,
          ),
        ],
        child: const HomeScreen(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('120 / 200 coins to unlock redeeming'), findsOneWidget);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    expect(find.text('Active'), findsOneWidget);
  });

  testWidgets('BusinessDetailScreen disables Redeem when wallet is locked and enables when active',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();

    const business = Business(id: 'b1', name: 'Cafe X', category: 'CAFE', status: 'ACTIVE');
    const services = [
      Service(id: 's1', businessId: 'b1', name: 'Buna', priceCoins: 10, stock: 5),
    ];

    // Locked wallet
    await tester.pumpWidget(
      _harness(
        prefs: prefs,
        wallets: const [
          Wallet(
            businessId: 'b1',
            businessName: 'Cafe X',
            balance: 50,
            joinedAt: '2026-12-10T00:00:00.000Z',
            activated: false,
            threshold: 200,
            coinsToActivate: 150,
          ),
        ],
        services: services,
        child: const BusinessDetailScreen(businessId: 'b1', business: business),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('50 / 200 coins to unlock redeeming'), findsOneWidget);
    expect(find.text('Collect 150 more coins to unlock redeeming here.'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Redeem'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    final lockedBtn = tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Redeem'));
    expect(lockedBtn.onPressed, isNull);

    // Active wallet
    await tester.pumpWidget(
      _harness(
        prefs: prefs,
        wallets: const [
          Wallet(
            businessId: 'b1',
            businessName: 'Cafe X',
            balance: 50,
            joinedAt: '2026-12-10T00:00:00.000Z',
            activated: true,
            threshold: 200,
            coinsToActivate: 0,
          ),
        ],
        services: services,
        child: const BusinessDetailScreen(businessId: 'b1', business: business),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Active'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Redeem'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    final activeBtn = tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Redeem'));
    expect(activeBtn.onPressed, isNotNull);
  });

  testWidgets('RedemptionConfirmScreen shows locked warning and blocks confirm', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();

    final lookup = RedemptionLookup(
      code: 'ABC123',
      status: 'PENDING',
      serviceName: 'Buna',
      priceCoins: 10,
      expiresAt: DateTime.now().add(const Duration(minutes: 5)),
      customerId: 'c1',
      customerPhone: '+251911000000',
      businessId: 'b1',
      locked: true,
      coinsNeeded: 80,
    );

    await tester.pumpWidget(
      _harness(
        prefs: prefs,
        wallets: const [],
        lookup: lookup,
        child: const RedemptionConfirmScreen(code: 'ABC123'),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.text('Wallet locked: customer needs 80 more coins to unlock redeeming.'),
      findsOneWidget,
    );
    final confirmBtn = tester.widget<FilledButton>(find.byType(FilledButton));
    expect(confirmBtn.onPressed, isNull);
  });
}
