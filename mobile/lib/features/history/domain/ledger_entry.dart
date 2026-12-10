class LedgerEntry {
  const LedgerEntry({
    required this.id,
    required this.type,
    required this.businessId,
    required this.businessName,
    required this.coins,
    required this.createdAt,
    this.amountEtb,
  });

  final String id;
  final String type;
  final String businessId;
  final String businessName;
  final int coins;
  final String? amountEtb;
  final String createdAt;

  factory LedgerEntry.fromJson(Map<String, dynamic> json) => LedgerEntry(
        id: json['id'] as String,
        type: json['type'] as String,
        businessId: json['businessId'] as String,
        businessName: json['businessName'] as String,
        coins: json['coins'] as int,
        amountEtb: json['amountEtb'] as String?,
        createdAt: json['createdAt'] as String,
      );
}
