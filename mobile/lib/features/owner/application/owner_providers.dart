import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';

import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';
import 'owner_business_controller.dart';
import 'owner_payment_controller.dart';

final ownerRefreshProvider = StateProvider<int>((ref) => 0);
final ownerPeriodProvider = StateProvider<String>((ref) => 'daily');

class OwnerDashboardData {
  const OwnerDashboardData({
    required this.report,
    required this.analytics,
    required this.recentTransactions,
    required this.todayTransactions,
    required this.paymentSummary,
  });

  final OwnerReport report;
  final CustomerAnalytics analytics;
  final List<TransactionItem> recentTransactions;
  final int todayTransactions;
  final PaymentSummary paymentSummary;
}

DateTime _startOfAddisToday() {
  final shifted = DateTime.now().toUtc().add(const Duration(hours: 3));
  final dayStart = DateTime.utc(shifted.year, shifted.month, shifted.day);
  return dayStart.subtract(const Duration(hours: 3));
}

final ownerDashboardProvider =
    FutureProvider.autoDispose<OwnerDashboardData>((ref) async {
  final businessId = ref.watch(activeOwnerBusinessIdProvider);
  if (businessId == null) {
    throw StateError('NO_BUSINESS');
  }
  final period = ref.watch(ownerPeriodProvider);
  ref.watch(ownerRefreshProvider);
  ref.watch(ownerPaymentsRefreshProvider);
  final api = ref.read(ownerApiProvider);
  final now = DateTime.now().toUtc();
  final from = now.subtract(Duration(days: period == 'monthly' ? 180 : 30));

  // Smart Payment Rewards is optional on older backends: a missing payments
  // endpoint must not take down the whole dashboard.
  final results = await Future.wait<Object?>([
    api.report(businessId, period: period, from: from, to: now),
    api.customerAnalytics(businessId),
    api.transactions(businessId, limit: 5),
    api.transactions(businessId, limit: 100, from: _startOfAddisToday(), to: now),
    api.paymentSummary(businessId).catchError((_) => PaymentSummary.empty),
  ]);
  final report = results[0] as OwnerReport;
  final analytics = results[1] as CustomerAnalytics;
  final recentTransactions = results[2] as Paged<TransactionItem>;
  final todayTransactions = results[3] as Paged<TransactionItem>;
  final paymentSummary = results[4] as PaymentSummary;

  return OwnerDashboardData(
    report: report,
    analytics: analytics,
    recentTransactions: recentTransactions.data,
    todayTransactions: todayTransactions.data.length,
    paymentSummary: paymentSummary,
  );
});

final ownerReportProvider = FutureProvider.autoDispose
    .family<OwnerReport, ({String businessId, String period, DateTime from, DateTime to})>(
  (ref, args) async {
    ref.watch(ownerRefreshProvider);
    return ref.read(ownerApiProvider).report(
          args.businessId,
          period: args.period,
          from: args.from,
          to: args.to,
        );
  },
);

final ownerBusinessProvider =
    FutureProvider.autoDispose.family<OwnerBusiness, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).business(businessId);
});

final ownerCoinRulesProvider =
    FutureProvider.autoDispose.family<List<CoinRule>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).coinRules(businessId);
});

final ownerServicesProvider =
    FutureProvider.autoDispose.family<Paged<OwnerService>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).services(businessId, limit: 100);
});

final ownerCampaignsProvider =
    FutureProvider.autoDispose.family<Paged<Campaign>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).campaigns(businessId, limit: 100);
});

final ownerStaffProvider =
    FutureProvider.autoDispose.family<Paged<StaffMember>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).staffList(businessId, limit: 100);
});

final ownerCardsProvider =
    FutureProvider.autoDispose.family<List<PhysicalCardItem>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).cards(businessId);
});

final ownerSubscriptionsProvider =
    FutureProvider.autoDispose.family<List<SubscriptionItem>, String>((ref, businessId) async {
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).subscriptions(businessId);
});

class OwnerCustomerQuery {
  const OwnerCustomerQuery({
    this.search = '',
    this.status,
    this.claimed,
    this.sort = 'newest',
  });

  final String search;
  final String? status;
  final String? claimed;
  final String sort;

  @override
  bool operator ==(Object other) =>
      other is OwnerCustomerQuery &&
      other.search == search &&
      other.status == status &&
      other.claimed == claimed &&
      other.sort == sort;

  @override
  int get hashCode => Object.hash(search, status, claimed, sort);
}

class OwnerCustomerPage {
  const OwnerCustomerPage({required this.page, required this.analytics});

  final Paged<OwnerCustomer> page;
  final CustomerAnalytics analytics;
}

final ownerCustomersProvider = FutureProvider.autoDispose
    .family<OwnerCustomerPage, ({String businessId, OwnerCustomerQuery query})>(
  (ref, args) async {
    ref.watch(ownerRefreshProvider);
    final api = ref.read(ownerApiProvider);
    final results = await Future.wait<Object?>([
      api.customers(
        args.businessId,
        limit: 100,
        search: args.query.search,
        status: args.query.status,
        claimed: args.query.claimed,
        sort: args.query.sort,
      ),
      api.customerAnalytics(args.businessId),
    ]);
    return OwnerCustomerPage(
      page: results[0] as Paged<OwnerCustomer>,
      analytics: results[1] as CustomerAnalytics,
    );
  },
);

class OwnerTxQuery {
  const OwnerTxQuery({this.type = 'ALL', this.from, this.to, this.customerId});

  final String type;
  final DateTime? from;
  final DateTime? to;
  final String? customerId;

  @override
  bool operator ==(Object other) =>
      other is OwnerTxQuery &&
      other.type == type &&
      other.from == from &&
      other.to == to &&
      other.customerId == customerId;

  @override
  int get hashCode => Object.hash(type, from, to, customerId);
}

final ownerTransactionsProvider = FutureProvider.autoDispose
    .family<Paged<TransactionItem>, ({String businessId, OwnerTxQuery query})>(
  (ref, args) async {
    ref.watch(ownerRefreshProvider);
    return ref.read(ownerApiProvider).transactions(
          args.businessId,
          limit: 100,
          type: args.query.type,
          from: args.query.from,
          to: args.query.to,
          customerId: args.query.customerId,
        );
  },
);

class OwnerPaymentQuery {
  const OwnerPaymentQuery({
    this.tab,
    this.search = '',
    this.providerId,
    this.from,
    this.to,
  });

  final String? tab;
  final String search;
  final String? providerId;
  final DateTime? from;
  final DateTime? to;

  @override
  bool operator ==(Object other) =>
      other is OwnerPaymentQuery &&
      other.tab == tab &&
      other.search == search &&
      other.providerId == providerId &&
      other.from == from &&
      other.to == to;

  @override
  int get hashCode => Object.hash(tab, search, providerId, from, to);
}

final ownerPaymentSummaryProvider =
    FutureProvider.autoDispose<PaymentSummary>((ref) async {
  final businessId = ref.watch(activeOwnerBusinessIdProvider);
  if (businessId == null) return PaymentSummary.empty;
  ref.watch(ownerPaymentsRefreshProvider);
  ref.watch(ownerRefreshProvider);
  try {
    return await ref.read(ownerApiProvider).paymentSummary(businessId);
  } catch (_) {
    // Optional feature: a backend without the payments endpoints still works.
    return PaymentSummary.empty;
  }
});

final ownerPaymentsProvider = FutureProvider.autoDispose
    .family<PaymentPage, ({String businessId, OwnerPaymentQuery query})>(
  (ref, args) async {
    ref.watch(ownerPaymentsRefreshProvider);
    ref.watch(ownerRefreshProvider);
    return ref.read(ownerApiProvider).payments(
          args.businessId,
          tab: args.query.tab,
          search: args.query.search,
          providerId: args.query.providerId,
          from: args.query.from,
          to: args.query.to,
          limit: 50,
        );
  },
);

final ownerPaymentDetailProvider =
    FutureProvider.autoDispose.family<PaymentItem, ({String businessId, String paymentId})>(
  (ref, args) async {
    ref.watch(ownerPaymentsRefreshProvider);
    ref.watch(ownerRefreshProvider);
    return ref.read(ownerApiProvider).payment(args.businessId, args.paymentId);
  },
);

final ownerPaymentEvidenceProvider = FutureProvider.autoDispose
    .family<PaymentEvidenceSummary, ({String businessId, String paymentId})>(
  (ref, args) async {
    ref.watch(ownerPaymentsRefreshProvider);
    ref.watch(ownerRefreshProvider);
    return ref.read(ownerApiProvider).paymentEvidence(args.businessId, args.paymentId);
  },
);

final ownerPaymentEvidenceImageProvider = FutureProvider.autoDispose
    .family<Uint8List, ({String businessId, String paymentId, String evidenceId})>(
  (ref, args) async {
    return ref.read(ownerApiProvider).paymentEvidenceImage(
          args.businessId,
          args.paymentId,
          args.evidenceId,
        );
  },
);

final ownerPaymentNameMatchSettingsProvider = FutureProvider.autoDispose
    .family<PaymentNameMatchSettings, String>((ref, businessId) async {
  ref.watch(ownerPaymentsRefreshProvider);
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).paymentNameMatchSettings(businessId);
});

final ownerPayerAliasesProvider = FutureProvider.autoDispose
    .family<List<PaymentPayerAlias>, String>((ref, businessId) async {
  ref.watch(ownerPaymentsRefreshProvider);
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).payerAliases(businessId);
});

final ownerReceivingAccountsProvider = FutureProvider.autoDispose
    .family<List<PaymentReceivingAccount>, String>((ref, businessId) async {
  ref.watch(ownerPaymentsRefreshProvider);
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).receivingAccounts(businessId);
});

final ownerSmsReviewsProvider = FutureProvider.autoDispose
    .family<List<SmsReviewItem>, String>((ref, businessId) async {
  ref.watch(ownerPaymentsRefreshProvider);
  ref.watch(ownerRefreshProvider);
  return ref.read(ownerApiProvider).smsReviews(businessId, status: 'PENDING');
});
