/// An offline earn that synced and unlocked redeeming for the customer's wallet.
/// Persisted until dismissed so staff see the unlock confirmation after sync.
class UnlockedEarn {
  const UnlockedEarn({
    required this.idempotencyKey,
    required this.amountEtb,
    required this.unlockedAt,
    this.clientId,
  });

  final String idempotencyKey;
  final String amountEtb;
  final DateTime unlockedAt;
  final String? clientId;

  String get clientLabel {
    final id = clientId;
    if (id == null || id.isEmpty) return '';
    return id.length <= 8 ? id : id.substring(0, 8);
  }

  factory UnlockedEarn.fromJson(Map<String, dynamic> json) => UnlockedEarn(
        idempotencyKey: json['idempotencyKey'] as String,
        amountEtb: json['amountEtb'] as String,
        unlockedAt: DateTime.parse(json['unlockedAt'] as String),
        clientId: json['clientId'] as String?,
      );

  Map<String, dynamic> toJson() => {
        'idempotencyKey': idempotencyKey,
        'amountEtb': amountEtb,
        'unlockedAt': unlockedAt.toIso8601String(),
        'clientId': clientId,
      };
}
