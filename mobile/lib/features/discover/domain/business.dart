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
  });

  final String id;
  final String name;
  final String status;
  final String? logoUrl;
  final String? category;
  final String? description;
  final String? address;
  final String? city;

  factory Business.fromJson(Map<String, dynamic> json) => Business(
        id: json['id'] as String,
        name: json['name'] as String,
        status: json['status'] as String,
        logoUrl: json['logoUrl'] as String?,
        category: json['category'] as String?,
        description: json['description'] as String?,
        address: json['address'] as String?,
        city: json['city'] as String?,
      );

  /// Category slugs used by the Discover chips ("hotel", "restaurant", …).
  String get categorySlug => (category ?? '').toLowerCase().trim();
}

class BusinessPage {
  const BusinessPage(this.items, this.nextCursor);

  final List<Business> items;
  final String? nextCursor;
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
        businessId: json['businessId'] as String,
        name: json['name'] as String,
        priceCoins: json['priceCoins'] as int,
        description: json['description'] as String?,
        stock: json['stock'] as int?,
        imageUrl: json['imageUrl'] as String?,
      );
}
