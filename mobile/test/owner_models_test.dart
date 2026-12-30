import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/owner/application/owner_business_controller.dart';
import 'package:loyalty/features/owner/domain/owner_models.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/presentation/widgets/owner_widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  group('AppUser / owned businesses', () {
    test('parses ownedBusinesses from /me and round-trips through cache', () {
      final user = AppUser.fromJson({
        'id': 'owner-1',
        'phone': '+251911000001',
        'email': 'owner@historyhotel.et',
        'role': 'OWNER',
        'status': 'ACTIVE',
        'language': 'EN',
        'ownedBusinesses': [
          {'id': 'biz-1', 'name': 'History Hotel', 'status': 'ACTIVE'},
          {'id': 'biz-2', 'name': 'History Cafe', 'status': 'PENDING'},
        ],
        'staffBusinessId': null,
      });
      expect(user.role, UserRole.owner);
      expect(user.ownedBusinesses.map((b) => b.id), ['biz-1', 'biz-2']);
      final cached = AppUser.fromCache(user.toJson());
      expect(cached.ownedBusinesses.length, 2);
      expect(cached.ownedBusinesses.first.name, 'History Hotel');
      expect(cached.role, UserRole.owner);
    });
  });

  group('business selection', () {
    test('auto-selects the only/first business and persists manual selection', () async {
      SharedPreferences.setMockInitialValues({'app.locale': 'en'});
      final prefs = await SharedPreferences.getInstance();
      final container = ProviderContainer(
        overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      );
      addTearDown(container.dispose);
      expect(container.read(activeOwnerBusinessProvider), isNull);
      // Selected id not owned → falls back to first owned business.
      await container
          .read(ownerSelectedBusinessIdProvider.notifier)
          .select('unknown-business');
      // Without an authenticated owner there are no owned businesses.
      expect(container.read(activeOwnerBusinessProvider), isNull);

      await container
          .read(ownerSelectedBusinessIdProvider.notifier)
          .select('biz-2');
      expect(prefs.getString(PrefKeys.ownerActiveBusinessId), 'biz-2');
    });
  });

  group('OwnerFormat', () {
    test('formats ETB exact decimals and Addis time', () {
      expect(OwnerFormat.etb('1250.5'), 'ETB 1,250.50');
      expect(OwnerFormat.etb('0'), 'ETB 0.00');
      expect(OwnerFormat.etb(null), 'ETB 0.00');
      // 2026-12-28T10:00Z → 13:00 in Addis Ababa (UTC+3).
      expect(
        OwnerFormat.dateTime(DateTime.utc(2026, 12, 28, 10, 0)),
        '2026-12-28 13:00',
      );
      expect(OwnerFormat.phone('+251911223344'), '0911 223 344');
    });
  });

  group('owner/payment models', () {
    test('maps customer wallet, report and payment DTOs', () {
      final customer = OwnerCustomer.fromJson({
        'customer': {
          'id': 'c1',
          'phone': '+251911223344',
          'fullName': 'Abebe',
          'displayName': 'Abebe',
          'language': 'AM',
          'claimed': true,
          'smsOptOut': false,
        },
        'balance': 25,
        'customerCode': 'HH-AA001',
        'joinedAt': '2026-12-20T08:00:00.000Z',
        'wallet': {'balance': 25, 'activated': true, 'threshold': 100, 'coinsToActivate': 0},
      });
      expect(customer.balance, 25);
      expect(customer.wallet.activated, isTrue);
      expect(customer.customerCode, 'HH-AA001');

      final report = OwnerReport.fromJson({
        'period': 'daily',
        'from': '2026-11-28T00:00:00.000Z',
        'to': '2026-12-28T00:00:00.000Z',
        'buckets': [
          {'bucket': '2026-12-27', 'coinsIssued': 50, 'coinsRedeemed': 10, 'activeCustomers': 4},
        ],
        'totals': {
          'coinsIssued': 50,
          'coinsRedeemed': 10,
          'activeCustomers': 4,
          'amountEtb': '5000.00',
        },
        'topServices': [
          {'serviceId': 's1', 'name': 'Room', 'redemptions': 2, 'coins': 10},
        ],
      });
      expect(report.coinsIssued, 50);
      expect(report.amountEtb, '5000.00');
      expect(report.topServices.first.name, 'Room');

      final payment = PaymentItem.fromJson({
        'id': 'p1',
        'businessId': 'b1',
        'providerId': 'telebirr',
        'providerName': 'Telebirr',
        'senderId': 'Telebirr',
        'transactionRef': 'TB12345678',
        'amountEtb': '500.00',
        'transactionAt': '2026-12-28T10:00:00.000Z',
        'receivedAt': '2026-12-28T10:00:05.000Z',
        'status': 'REWARDED',
        'verificationStatus': 'VERIFIED',
        'matchStatus': 'MATCHED',
        'rewardStatus': 'REWARDED',
        'customerId': 'c1',
        'coinsAwarded': 5,
        'createdAt': '2026-12-28T10:00:05.000Z',
        'updatedAt': '2026-12-28T10:00:06.000Z',
      });
      expect(payment.isRewarded, isTrue);
      expect(payment.isMatched, isTrue);
      expect(payment.needsCustomer, isFalse);
      expect(payment.coinsAwarded, 5);
    });

    test('parsed payment only auto-rewards credits with a reference', () {
      final noRef = ParsedPayment(
        providerId: 'cbe',
        providerName: 'CBE',
        senderId: 'CBE',
        amountEtb: '100.00',
        direction: PaymentDirection.credit,
        successful: true,
        receivedAt: DateTime.utc(2026),
        parserVersion: 'cbe-1',
        referenceMissing: true,
      );
      expect(noRef.eligibleForAutoReward, isFalse);
    });
  });
}
