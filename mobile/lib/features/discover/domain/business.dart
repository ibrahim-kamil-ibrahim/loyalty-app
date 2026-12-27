class Business {
  const Business({
    required this.id,
    required this.name,
    required this.status,
    this.logoUrl,
    this.category,
    this.description,
    this.address,
    this.city,
    this.coinRule,
    this.services = const [],
  });

  final String id;
  final String name;
  final String status;
  final String? logoUrl;
  final String? category;
  final String? description;
  final String? address;
  final String? city;
  final CoinRule? coinRule;

  /// Active services with coin prices returned by discovery.
  final List<Service> services;

  factory Business.fromJson(Map<String, dynamic> json) => Business(
        id: json['id'] as String,
        name: json['name'] as String,
        status: json['status'] as String? ?? 'ACTIVE',
        logoUrl: json['logoUrl'] as String?,
        category: json['category'] as String?,
        description: json['description'] as String?,
        address: json['address'] as String?,
        city: json['city'] as String?,
        coinRule: json['coinRule'] is Map<String, dynamic>
            ? CoinRule.fromJson(json['coinRule'] as Map<String, dynamic>)
            : null,
        services: (json['services'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(Service.fromJson)
            .toList(growable: false),
      );

  /// Canonical category slug used by the Discover chips.
  String get categorySlug {
    final raw = (category ?? '')
        .trim()
        .toLowerCase()
        .replaceAll(RegExp(r'[\u0300-\u036f]'), '');
    return switch (raw) {
      'hotel' || 'hotels' => 'hotel',
      'restaurant' || 'restaurants' => 'restaurant',
      'cafe' || 'cafes' || 'café' || 'cafés' || 'coffee' => 'cafe',
      'shop' || 'shops' || 'store' || 'stores' => 'shop',
      _ => 'other',
    };
  }
}

class BusinessPage {
  const BusinessPage(this.items, this.nextCursor);

  final List<Business> items;
  final String? nextCursor;
}

class BusinessCategory {
  const BusinessCategory({required this.key, this.businessCount = 0});

  final String key;
  final int businessCount;

  factory BusinessCategory.fromJson(Map<String, dynamic> json) => BusinessCategory(
        key: json['key'] as String,
        businessCount: (json['businessCount'] as num?)?.toInt() ?? 0,
      );
}

class CoinRule {
  const CoinRule({
    required this.etbPerCoin,
    required this.bonusMultiplier,
    this.minPurchaseEtb,
    required this.dailyLimitPerCustomer,
    this.maxCoinsPerTransaction,
    this.maxWalletBalance,
    required this.joinBonusCoins,
    this.redeemActivationCoins,
    this.coinExpiryDays = 0,
  });

  final double etbPerCoin;
  final double bonusMultiplier;
  final double? minPurchaseEtb;
  final int dailyLimitPerCustomer;
  final int? maxCoinsPerTransaction;
  final int? maxWalletBalance;
  final int joinBonusCoins;
  final int? redeemActivationCoins;
  final int coinExpiryDays;

  factory CoinRule.fromJson(Map<String, dynamic> json) => CoinRule(
        etbPerCoin: _num(json['etbPerCoin']),
        bonusMultiplier: _num(json['bonusMultiplier'], fallback: 1),
        minPurchaseEtb: _nullableNum(json['minPurchaseEtb']),
        dailyLimitPerCustomer: (json['dailyLimitPerCustomer'] as num?)?.toInt() ?? 0,
        maxCoinsPerTransaction: (json['maxCoinsPerTransaction'] as num?)?.toInt(),
        maxWalletBalance: (json['maxWalletBalance'] as num?)?.toInt(),
        joinBonusCoins: (json['joinBonusCoins'] as num?)?.toInt() ?? 0,
        redeemActivationCoins: (json['redeemActivationCoins'] as num?)?.toInt(),
        coinExpiryDays: (json['coinExpiryDays'] as num?)?.toInt() ?? 0,
      );
}

double _num(dynamic value, {double fallback = 0}) {
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value) ?? fallback;
  return fallback;
}

double? _nullableNum(dynamic value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}

class Service {
  const Service({
    required this.id,
    required this.businessId,
    required this.name,
    required this.priceCoins,
    this.description,
    this.stock,
    this.imageUrl,
  });

  final String id;
  final String businessId;
  final String name;
  final int priceCoins;
  final String? description;
  final int? stock;
  final String? imageUrl;

  bool get outOfStock => stock != null && stock! <= 0;

  factory Service.fromJson(Map<String, dynamic> json) => Service(
        id: json['id'] as String,
        businessId: json['businessId'] as String? ?? '',
        name: json['name'] as String,
        priceCoins: json['priceCoins'] as int,
        description: json['description'] as String?,
        stock: json['stock'] as int?,
        imageUrl: json['imageUrl'] as String?,
      );
}
