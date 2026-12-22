class StaffBusiness {
  const StaffBusiness({required this.id, required this.name, required this.status, this.city});

  final String id;
  final String name;
  final String status;
  final String? city;

  factory StaffBusiness.fromJson(Map<String, dynamic> json) => StaffBusiness(
        id: json['id'] as String,
        name: json['name'] as String,
        status: json['status'] as String,
        city: json['city'] as String?,
      );

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'status': status, 'city': city};
}

class StaffCoinRule {
  const StaffCoinRule({
    required this.etbPerCoin,
    required this.bonusMultiplier,
    required this.coinExpiryDays,
    required this.dailyLimitPerCustomer,
    required this.active,
    this.minPurchaseEtb,
    this.maxCoinsPerTransaction,
    this.maxWalletBalance,
  });

  final String etbPerCoin;
  final String bonusMultiplier;
  final int coinExpiryDays;
  final int dailyLimitPerCustomer;
  final bool active;

  /// Optional earn limits; null = no limit (mirror the server's coin rule).
  final String? minPurchaseEtb;
  final int? maxCoinsPerTransaction;
  final int? maxWalletBalance;

  factory StaffCoinRule.fromJson(Map<String, dynamic> json) => StaffCoinRule(
        etbPerCoin: json['etbPerCoin'] as String,
        bonusMultiplier: json['bonusMultiplier'] as String,
        coinExpiryDays: json['coinExpiryDays'] as int? ?? 0,
        dailyLimitPerCustomer: json['dailyLimitPerCustomer'] as int? ?? 0,
        active: json['active'] as bool? ?? true,
        minPurchaseEtb: json['minPurchaseEtb'] as String?,
        maxCoinsPerTransaction: json['maxCoinsPerTransaction'] as int?,
        maxWalletBalance: json['maxWalletBalance'] as int?,
      );

  Map<String, dynamic> toJson() => {
        'etbPerCoin': etbPerCoin,
        'bonusMultiplier': bonusMultiplier,
        'coinExpiryDays': coinExpiryDays,
        'dailyLimitPerCustomer': dailyLimitPerCustomer,
        'active': active,
        'minPurchaseEtb': minPurchaseEtb,
        'maxCoinsPerTransaction': maxCoinsPerTransaction,
        'maxWalletBalance': maxWalletBalance,
      };
}

class StaffShiftTotals {
  const StaffShiftTotals({
    required this.earnedCoins,
    required this.redeemedCoins,
    required this.earnCount,
    required this.redeemCount,
    required this.netCoins,
  });

  final int earnedCoins;
  final int redeemedCoins;
  final int earnCount;
  final int redeemCount;
  final int netCoins;

  factory StaffShiftTotals.fromJson(Map<String, dynamic> json) => StaffShiftTotals(
        earnedCoins: json['earnedCoins'] as int? ?? 0,
        redeemedCoins: json['redeemedCoins'] as int? ?? 0,
        earnCount: json['earnCount'] as int? ?? 0,
        redeemCount: json['redeemCount'] as int? ?? 0,
        netCoins: json['netCoins'] as int? ?? 0,
      );

  Map<String, dynamic> toJson() => {
        'earnedCoins': earnedCoins,
        'redeemedCoins': redeemedCoins,
        'earnCount': earnCount,
        'redeemCount': redeemCount,
        'netCoins': netCoins,
      };
}

class StaffTransaction {
  const StaffTransaction({
    required this.id,
    required this.type,
    required this.coins,
    required this.customerId,
    required this.customerPhone,
    required this.createdAt,
    this.amountEtb,
  });

  final String id;
  final String type;
  final int coins;
  final String? amountEtb;
  final String customerId;
  final String customerPhone;
  final String createdAt;

  factory StaffTransaction.fromJson(Map<String, dynamic> json) => StaffTransaction(
        id: json['id'] as String,
        type: json['type'] as String,
        coins: json['coins'] as int,
        amountEtb: json['amountEtb'] as String?,
        customerId: json['customerId'] as String,
        customerPhone: json['customerPhone'] as String,
        createdAt: json['createdAt'] as String,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'type': type,
        'coins': coins,
        'amountEtb': amountEtb,
        'customerId': customerId,
        'customerPhone': customerPhone,
        'createdAt': createdAt,
      };
}

/// Staff home + history payload for today's shift.
class StaffShift {
  const StaffShift({
    required this.business,
    required this.coinRule,
    required this.totals,
    required this.transactions,
    required this.nextCursor,
  });

  final StaffBusiness business;
  final StaffCoinRule? coinRule;
  final StaffShiftTotals totals;
  final List<StaffTransaction> transactions;
  final String? nextCursor;

  StaffShift append(StaffShift next) => StaffShift(
        business: business,
        coinRule: coinRule,
        totals: next.totals,
        transactions: [...transactions, ...next.transactions],
        nextCursor: next.nextCursor,
      );

  factory StaffShift.fromJson(Map<String, dynamic> json) => StaffShift(
        business: StaffBusiness.fromJson(json['business'] as Map<String, dynamic>),
        coinRule: json['coinRule'] == null
            ? null
            : StaffCoinRule.fromJson(json['coinRule'] as Map<String, dynamic>),
        totals: StaffShiftTotals.fromJson(json['totals'] as Map<String, dynamic>),
        transactions: (json['transactions'] as List<dynamic>? ?? [])
            .map((row) => StaffTransaction.fromJson(row as Map<String, dynamic>))
            .toList(),
        nextCursor: json['nextCursor'] as String?,
      );

  Map<String, dynamic> toJson() => {
        'business': business.toJson(),
        'coinRule': coinRule?.toJson(),
        'totals': totals.toJson(),
        'transactions': transactions.map((row) => row.toJson()).toList(),
        'nextCursor': nextCursor,
      };
}

class RedemptionLookup {
  const RedemptionLookup({
    required this.code,
    required this.status,
    required this.serviceName,
    required this.priceCoins,
    required this.expiresAt,
    required this.customerId,
    required this.customerPhone,
    required this.businessId,
    this.locked = false,
    this.coinsNeeded,
  });

  final String code;
  final String status;
  final String serviceName;
  final int priceCoins;
  final DateTime expiresAt;
  final String customerId;
  final String customerPhone;
  final String businessId;
  final bool locked;
  final int? coinsNeeded;

  bool get isPending => status == 'PENDING';
  bool get isExpired => DateTime.now().isAfter(expiresAt);

  factory RedemptionLookup.fromJson(Map<String, dynamic> json) => RedemptionLookup(
        code: json['code'] as String,
        status: json['status'] as String,
        serviceName: json['serviceName'] as String,
        priceCoins: json['priceCoins'] as int,
        expiresAt: DateTime.parse(json['expiresAt'] as String),
        customerId: json['customerId'] as String,
        customerPhone: json['customerPhone'] as String,
        businessId: json['businessId'] as String,
        locked: json['locked'] as bool? ?? false,
        coinsNeeded: json['coinsNeeded'] as int?,
      );
}

class RedemptionResult {
  const RedemptionResult({
    required this.redemptionId,
    required this.transactionId,
    required this.coins,
    required this.serviceName,
    required this.balanceAfter,
    required this.confirmedAt,
  });

  final String redemptionId;
  final String transactionId;
  final int coins;
  final String serviceName;
  final int balanceAfter;
  final String confirmedAt;

  factory RedemptionResult.fromJson(Map<String, dynamic> json) => RedemptionResult(
        redemptionId: json['redemptionId'] as String,
        transactionId: json['transactionId'] as String,
        coins: json['coins'] as int,
        serviceName: json['serviceName'] as String,
        balanceAfter: json['balanceAfter'] as int,
        confirmedAt: json['confirmedAt'] as String,
      );
}

class EarnTarget {
  const EarnTarget({this.clientToken, this.phone, this.customerCode})
      : assert(clientToken != null || phone != null || customerCode != null);

  final String? clientToken;
  final String? phone;
  final String? customerCode;
}

class StaffServiceItem {
  const StaffServiceItem({
    required this.id,
    required this.name,
    required this.priceCoins,
    this.description,
    this.stock,
  });

  final String id;
  final String name;
  final String? description;
  final int priceCoins;
  final int? stock;

  factory StaffServiceItem.fromJson(Map<String, dynamic> json) => StaffServiceItem(
        id: json['id'] as String,
        name: json['name'] as String,
        description: json['description'] as String?,
        priceCoins: json['priceCoins'] as int,
        stock: json['stock'] as int?,
      );
}

class EarnResult {
  const EarnResult({
    required this.transactionId,
    required this.coins,
    required this.amountEtb,
    required this.balanceAfter,
    this.cappedBy,
    this.activatedNow = false,
  });

  final String transactionId;
  final int coins;
  final String amountEtb;
  final int balanceAfter;

  /// Which limit reduced this award (e.g. `maxCoinsPerTransaction`); null = uncapped.
  final String? cappedBy;

  /// True when this earn crossed the business's redeem activation threshold.
  final bool activatedNow;

  factory EarnResult.fromJson(Map<String, dynamic> json) => EarnResult(
        transactionId: json['transactionId'] as String,
        coins: json['coins'] as int,
        amountEtb: json['amountEtb'] as String,
        balanceAfter: json['balanceAfter'] as int,
        cappedBy: json['cappedBy'] as String?,
        activatedNow: json['activatedNow'] as bool? ?? false,
      );
}

/// What the success screen shows: awarded online, or queued for sync.
class EarnOutcome {
  const EarnOutcome({
    required this.queued,
    required this.amountEtb,
    this.coins,
    this.balanceAfter,
    this.cappedBy,
    this.activatedNow = false,
  });

  final bool queued;
  final String amountEtb;
  final int? coins;
  final int? balanceAfter;

  /// Set when a limit reduced the award; the success screen says "limit reached".
  final String? cappedBy;

  /// True when this earn unlocked redeeming for the customer's wallet.
  final bool activatedNow;

  factory EarnOutcome.awarded(EarnResult result) => EarnOutcome(
        queued: false,
        amountEtb: result.amountEtb,
        coins: result.coins,
        balanceAfter: result.balanceAfter,
        cappedBy: result.cappedBy,
        activatedNow: result.activatedNow,
      );

  factory EarnOutcome.queued(String amountEtb) =>
      EarnOutcome(queued: true, amountEtb: amountEtb);
}
