// Domain models for the WAFA Owner app. Immutable; DTO mapping happens here
// so screens never depend on raw JSON.

int _int(dynamic value, [int fallback = 0]) =>
    value is num ? value.toInt() : int.tryParse('$value') ?? fallback;

String _str(dynamic value, [String fallback = '']) => value == null ? fallback : '$value';

DateTime _date(dynamic value) =>
    DateTime.tryParse('$value')?.toUtc() ?? DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);

class Paged<T> {
  const Paged({required this.data, this.nextCursor});

  final List<T> data;
  final String? nextCursor;
}

class OwnerBusiness {
  const OwnerBusiness({
    required this.id,
    required this.name,
    required this.status,
    required this.createdAt,
    this.ownerId,
    this.logoUrl,
    this.category,
    this.description,
    this.address,
    this.city,
    this.customerIdPrefix,
  });

  final String id;
  final String name;
  final String status;
  final String? ownerId;
  final String? logoUrl;
  final String? category;
  final String? description;
  final String? address;
  final String? city;
  final String? customerIdPrefix;
  final DateTime createdAt;

  factory OwnerBusiness.fromJson(Map<String, dynamic> json) => OwnerBusiness(
        id: json['id'] as String,
        name: _str(json['name'], 'Business'),
        status: _str(json['status'], 'PENDING'),
        ownerId: json['ownerId'] as String?,
        logoUrl: json['logoUrl'] as String?,
        category: json['category'] as String?,
        description: json['description'] as String?,
        address: json['address'] as String?,
        city: json['city'] as String?,
        customerIdPrefix: json['customerIdPrefix'] as String?,
        createdAt: _date(json['createdAt']),
      );
}

class CoinRule {
  const CoinRule({
    required this.id,
    required this.businessId,
    required this.etbPerCoin,
    required this.bonusMultiplier,
    required this.coinExpiryDays,
    required this.dailyLimitPerCustomer,
    required this.minPurchaseEtb,
    required this.maxCoinsPerTransaction,
    required this.maxWalletBalance,
    required this.redeemActivationCoins,
    required this.joinBonusCoins,
    required this.active,
    required this.createdAt,
  });

  final String id;
  final String businessId;
  final String etbPerCoin;
  final String bonusMultiplier;
  final int coinExpiryDays;
  final int dailyLimitPerCustomer;
  final String? minPurchaseEtb;
  final int? maxCoinsPerTransaction;
  final int? maxWalletBalance;
  final int? redeemActivationCoins;
  final int joinBonusCoins;
  final bool active;
  final DateTime createdAt;

  factory CoinRule.fromJson(Map<String, dynamic> json) => CoinRule(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        etbPerCoin: _str(json['etbPerCoin'], '100.00'),
        bonusMultiplier: _str(json['bonusMultiplier'], '1.00'),
        coinExpiryDays: _int(json['coinExpiryDays']),
        dailyLimitPerCustomer: _int(json['dailyLimitPerCustomer']),
        minPurchaseEtb: json['minPurchaseEtb']?.toString(),
        maxCoinsPerTransaction: (json['maxCoinsPerTransaction'] as num?)?.toInt(),
        maxWalletBalance: (json['maxWalletBalance'] as num?)?.toInt(),
        redeemActivationCoins: (json['redeemActivationCoins'] as num?)?.toInt(),
        joinBonusCoins: _int(json['joinBonusCoins']),
        active: json['active'] as bool? ?? true,
        createdAt: _date(json['createdAt']),
      );
}

class OwnerService {
  const OwnerService({
    required this.id,
    required this.businessId,
    required this.name,
    required this.priceCoins,
    required this.status,
    required this.createdAt,
    this.description,
    this.stock,
    this.imageUrl,
  });

  final String id;
  final String businessId;
  final String name;
  final String? description;
  final int priceCoins;
  final int? stock;
  final String? imageUrl;
  final String status;
  final DateTime createdAt;

  bool get isActive => status == 'ACTIVE';

  factory OwnerService.fromJson(Map<String, dynamic> json) => OwnerService(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        name: _str(json['name']),
        description: json['description'] as String?,
        priceCoins: _int(json['priceCoins']),
        stock: (json['stock'] as num?)?.toInt(),
        imageUrl: json['imageUrl'] as String?,
        status: _str(json['status'], 'ACTIVE'),
        createdAt: _date(json['createdAt']),
      );
}

class Campaign {
  const Campaign({
    required this.id,
    required this.businessId,
    required this.type,
    required this.multiplier,
    required this.startsAt,
    required this.endsAt,
    required this.status,
    required this.createdAt,
  });

  final String id;
  final String businessId;
  final String type; // MULTIPLIER | BONUS_COINS
  final String multiplier;
  final DateTime startsAt;
  final DateTime endsAt;
  final String status; // DRAFT | ACTIVE | ENDED
  final DateTime createdAt;

  factory Campaign.fromJson(Map<String, dynamic> json) => Campaign(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        type: _str(json['type'], 'MULTIPLIER'),
        multiplier: _str(json['multiplier'], '1.00'),
        startsAt: _date(json['startsAt']),
        endsAt: _date(json['endsAt']),
        status: _str(json['status'], 'DRAFT'),
        createdAt: _date(json['createdAt']),
      );
}

class StaffMember {
  const StaffMember({
    required this.id,
    required this.businessId,
    required this.status,
    required this.createdAt,
    required this.userId,
    required this.phone,
    required this.language,
    required this.userStatus,
    this.email,
  });

  final String id;
  final String businessId;
  final String status;
  final DateTime createdAt;
  final String userId;
  final String phone;
  final String? email;
  final String language;
  final String userStatus;

  bool get isActive => status == 'ACTIVE';

  factory StaffMember.fromJson(Map<String, dynamic> json) {
    final user = (json['user'] as Map<String, dynamic>?) ?? const {};
    return StaffMember(
      id: json['id'] as String,
      businessId: json['businessId'] as String,
      status: _str(json['status'], 'ACTIVE'),
      createdAt: _date(json['createdAt']),
      userId: _str(user['id'] ?? json['userId']),
      phone: _str(user['phone']),
      email: user['email'] as String?,
      language: _str(user['language'], 'EN'),
      userStatus: _str(user['status'], 'ACTIVE'),
    );
  }
}

class CreatedStaff {
  const CreatedStaff({required this.staff, required this.temporaryPassword});

  final StaffMember staff;
  final String temporaryPassword;

  factory CreatedStaff.fromJson(Map<String, dynamic> json) => CreatedStaff(
        staff: StaffMember.fromJson(json),
        temporaryPassword: _str(json['temporaryPassword']),
      );
}

class CustomerWalletState {
  const CustomerWalletState({
    required this.balance,
    required this.activated,
    this.threshold,
    this.coinsToActivate,
  });

  final int balance;
  final bool activated;
  final int? threshold;
  final int? coinsToActivate;

  factory CustomerWalletState.fromJson(Map<String, dynamic> json) => CustomerWalletState(
        balance: _int(json['balance']),
        activated: json['activated'] as bool? ?? false,
        threshold: (json['threshold'] as num?)?.toInt(),
        coinsToActivate: (json['coinsToActivate'] as num?)?.toInt(),
      );
}

class OwnerCustomer {
  const OwnerCustomer({
    required this.id,
    required this.phone,
    required this.displayName,
    required this.balance,
    required this.joinedAt,
    required this.wallet,
    this.fullName,
    this.email,
    this.language = 'EN',
    this.claimed = false,
    this.smsOptOut = false,
    this.customerCode,
  });

  final String id;
  final String phone;
  final String? fullName;
  final String displayName;
  final String? email;
  final String language;
  final bool claimed;
  final bool smsOptOut;
  final int balance;
  final String? customerCode;
  final DateTime joinedAt;
  final CustomerWalletState wallet;

  OwnerCustomer copyWith({
    int? balance,
    CustomerWalletState? wallet,
    bool? smsOptOut,
  }) =>
      OwnerCustomer(
        id: id,
        phone: phone,
        fullName: fullName,
        displayName: displayName,
        email: email,
        language: language,
        claimed: claimed,
        smsOptOut: smsOptOut ?? this.smsOptOut,
        balance: balance ?? this.balance,
        customerCode: customerCode,
        joinedAt: joinedAt,
        wallet: wallet ?? this.wallet,
      );

  factory OwnerCustomer.fromJson(Map<String, dynamic> json) {
    final customer = (json['customer'] as Map<String, dynamic>?) ?? const {};
    final wallet = (json['wallet'] as Map<String, dynamic>?) ?? const {};
    final balance = _int(json['balance'] ?? wallet['balance']);
    return OwnerCustomer(
      id: _str(customer['id'] ?? json['id']),
      phone: _str(customer['phone'] ?? json['phone']),
      fullName: customer['fullName'] as String?,
      displayName: _str(customer['displayName'] ?? customer['fullName'] ?? customer['phone'] ?? json['phone'], 'Customer'),
      email: customer['email'] as String?,
      language: _str(customer['language'] ?? json['language'], 'EN'),
      claimed: customer['claimed'] as bool? ?? false,
      smsOptOut: customer['smsOptOut'] as bool? ?? json['smsOptOut'] as bool? ?? false,
      balance: balance,
      customerCode: (json['customerCode'] ?? customer['customerCode']) as String?,
      joinedAt: _date(json['joinedAt']),
      wallet: CustomerWalletState(
        balance: _int(wallet['balance'] ?? balance),
        activated: wallet['activated'] as bool? ?? false,
        threshold: (wallet['threshold'] as num?)?.toInt(),
        coinsToActivate: (wallet['coinsToActivate'] as num?)?.toInt(),
      ),
    );
  }
}

class CustomerAnalytics {
  const CustomerAnalytics({
    required this.totalCustomers,
    required this.activeWallets,
    required this.lockedWallets,
    required this.claimedCustomers,
    required this.unclaimedCustomers,
    required this.smsEnabledCount,
    required this.smsOptOutCount,
    required this.totalCoins,
    required this.avgBalance,
    required this.newLast7Days,
    required this.newLast30Days,
    required this.languages,
    required this.topCustomers,
  });

  final int totalCustomers;
  final int activeWallets;
  final int lockedWallets;
  final int claimedCustomers;
  final int unclaimedCustomers;
  final int smsEnabledCount;
  final int smsOptOutCount;
  final int totalCoins;
  final double avgBalance;
  final int newLast7Days;
  final int newLast30Days;
  final Map<String, int> languages;
  final List<TopCustomer> topCustomers;

  factory CustomerAnalytics.fromJson(Map<String, dynamic> json) => CustomerAnalytics(
        totalCustomers: _int(json['totalCustomers']),
        activeWallets: _int(json['activeWallets']),
        lockedWallets: _int(json['lockedWallets']),
        claimedCustomers: _int(json['claimedCustomers']),
        unclaimedCustomers: _int(json['unclaimedCustomers']),
        smsEnabledCount: _int(json['smsEnabledCount']),
        smsOptOutCount: _int(json['smsOptOutCount']),
        totalCoins: _int(json['totalCoins']),
        avgBalance: (json['avgBalance'] as num?)?.toDouble() ?? 0,
        newLast7Days: _int(json['newLast7Days']),
        newLast30Days: _int(json['newLast30Days']),
        languages: ((json['languages'] as Map<String, dynamic>?) ?? const {})
            .map((key, value) => MapEntry(key, _int(value))),
        topCustomers: ((json['topCustomers'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(TopCustomer.fromJson)
            .toList(growable: false),
      );
}

class TopCustomer {
  const TopCustomer({
    required this.id,
    required this.displayName,
    required this.phone,
    required this.balance,
    required this.activated,
    this.customerCode,
  });

  final String id;
  final String displayName;
  final String phone;
  final String? customerCode;
  final int balance;
  final bool activated;

  factory TopCustomer.fromJson(Map<String, dynamic> json) => TopCustomer(
        id: json['id'] as String,
        displayName: _str(json['displayName']),
        phone: _str(json['phone']),
        customerCode: json['customerCode'] as String?,
        balance: _int(json['balance']),
        activated: json['activated'] as bool? ?? false,
      );
}

class TransactionItem {
  const TransactionItem({
    required this.id,
    required this.type,
    required this.coins,
    required this.createdAt,
    this.amountEtb,
    this.customerId,
    this.customerPhone,
    this.staffPhone,
    this.referenceId,
  });

  final String id;
  final String type; // EARN | REDEEM | ADJUST | EXPIRE
  final int coins;
  final String? amountEtb;
  final String? customerId;
  final String? customerPhone;
  final String? staffPhone;
  final String? referenceId;
  final DateTime createdAt;

  factory TransactionItem.fromJson(Map<String, dynamic> json) {
    final customer = (json['customer'] as Map<String, dynamic>?) ?? const {};
    final staff = json['staff'] as Map<String, dynamic>?;
    return TransactionItem(
      id: json['id'] as String,
      type: _str(json['type'], 'ADJUST'),
      coins: _int(json['coins']),
      amountEtb: json['amountEtb']?.toString(),
      customerId: customer['id'] as String?,
      customerPhone: customer['phone'] as String?,
      staffPhone: staff?['phone'] as String?,
      referenceId: json['referenceId'] as String?,
      createdAt: _date(json['createdAt']),
    );
  }
}

class ReportBucket {
  const ReportBucket({
    required this.bucket,
    required this.coinsIssued,
    required this.coinsRedeemed,
    required this.activeCustomers,
  });

  final String bucket;
  final int coinsIssued;
  final int coinsRedeemed;
  final int activeCustomers;

  factory ReportBucket.fromJson(Map<String, dynamic> json) => ReportBucket(
        bucket: _str(json['bucket']),
        coinsIssued: _int(json['coinsIssued']),
        coinsRedeemed: _int(json['coinsRedeemed']),
        activeCustomers: _int(json['activeCustomers']),
      );
}

class TopServiceStat {
  const TopServiceStat({
    required this.serviceId,
    required this.name,
    required this.redemptions,
    required this.coins,
  });

  final String serviceId;
  final String name;
  final int redemptions;
  final int coins;

  factory TopServiceStat.fromJson(Map<String, dynamic> json) => TopServiceStat(
        serviceId: _str(json['serviceId']),
        name: _str(json['name']),
        redemptions: _int(json['redemptions']),
        coins: _int(json['coins']),
      );
}

class OwnerReport {
  const OwnerReport({
    required this.period,
    required this.from,
    required this.to,
    required this.buckets,
    required this.coinsIssued,
    required this.coinsRedeemed,
    required this.activeCustomers,
    required this.amountEtb,
    required this.topServices,
  });

  final String period;
  final DateTime from;
  final DateTime to;
  final List<ReportBucket> buckets;
  final int coinsIssued;
  final int coinsRedeemed;
  final int activeCustomers;
  final String amountEtb;
  final List<TopServiceStat> topServices;

  factory OwnerReport.fromJson(Map<String, dynamic> json) {
    final totals = (json['totals'] as Map<String, dynamic>?) ?? const {};
    return OwnerReport(
      period: _str(json['period'], 'daily'),
      from: _date(json['from']),
      to: _date(json['to']),
      buckets: ((json['buckets'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(ReportBucket.fromJson)
          .toList(growable: false),
      coinsIssued: _int(totals['coinsIssued']),
      coinsRedeemed: _int(totals['coinsRedeemed']),
      activeCustomers: _int(totals['activeCustomers']),
      amountEtb: _str(totals['amountEtb'], '0.00'),
      topServices: ((json['topServices'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(TopServiceStat.fromJson)
          .toList(growable: false),
    );
  }
}

class PhysicalCardItem {
  const PhysicalCardItem({
    required this.id,
    required this.businessId,
    required this.businessName,
    required this.cardCode,
    required this.qrToken,
    required this.etbPerCoin,
    required this.bonusMultiplier,
    required this.status,
    required this.createdAt,
    this.designTemplate = 'navy-gold',
    this.customerId,
    this.customerName,
    this.customerPhone,
    this.walletBalance,
    this.loadedAmountEtb,
    this.assignedAt,
    this.frontImageUrl,
    this.backImageUrl,
  });

  final String id;
  final String businessId;
  final String businessName;
  final String cardCode;
  final String qrToken;
  final String designTemplate;
  final String? frontImageUrl;
  final String? backImageUrl;
  final String etbPerCoin;
  final String bonusMultiplier;
  final String status; // GENERATED | ACTIVE | DISABLED
  final String? customerId;
  final String? customerName;
  final String? customerPhone;
  final int? walletBalance;
  final String? loadedAmountEtb;
  final DateTime? assignedAt;
  final DateTime createdAt;

  bool get isAssigned => customerId != null;

  factory PhysicalCardItem.fromJson(Map<String, dynamic> json) => PhysicalCardItem(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        businessName: _str(json['businessName']),
        cardCode: _str(json['cardCode']),
        qrToken: _str(json['qrToken']),
        designTemplate: _str(json['designTemplate'], 'navy-gold'),
        frontImageUrl: json['frontImageUrl'] as String?,
        backImageUrl: json['backImageUrl'] as String?,
        etbPerCoin: _str(json['etbPerCoin'], '100.00'),
        bonusMultiplier: _str(json['bonusMultiplier'], '1.00'),
        status: _str(json['status'], 'GENERATED'),
        customerId: json['customerId'] as String?,
        customerName: json['customerName'] as String?,
        customerPhone: json['customerPhone'] as String?,
        walletBalance: (json['walletBalance'] as num?)?.toInt(),
        loadedAmountEtb: json['loadedAmountEtb']?.toString(),
        assignedAt: json['assignedAt'] == null ? null : _date(json['assignedAt']),
        createdAt: _date(json['createdAt']),
      );
}

class SubscriptionItem {
  const SubscriptionItem({
    required this.id,
    required this.businessId,
    required this.plan,
    required this.startsAt,
    required this.endsAt,
    required this.status,
    required this.createdAt,
  });

  final String id;
  final String businessId;
  final String plan;
  final DateTime startsAt;
  final DateTime endsAt;
  final String status;
  bool get isActive => status == 'ACTIVE';
  final DateTime createdAt;

  factory SubscriptionItem.fromJson(Map<String, dynamic> json) => SubscriptionItem(
        id: json['id'] as String,
        businessId: json['businessId'] as String,
        plan: _str(json['plan'], 'FREE'),
        startsAt: _date(json['startsAt']),
        endsAt: _date(json['endsAt']),
        status: _str(json['status'], 'ACTIVE'),
        createdAt: _date(json['createdAt']),
      );
}
