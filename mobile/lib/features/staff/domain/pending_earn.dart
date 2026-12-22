import '../../../core/utils/jwt.dart';

/// One EARN captured while offline, persisted until it syncs.
///
/// Supports either a scanned QR [clientToken] or a manually entered [phone].
/// The idempotency key is created at capture time, so retries (even after an
/// app restart) can never award the same earn twice.
class PendingEarn {
  const PendingEarn({
    required this.idempotencyKey,
    this.clientToken,
    this.phone,
    this.customerCode,
    required this.amountEtb,
    required this.createdAt,
    this.clientId,
  });

  final String idempotencyKey;
  final String? clientToken;
  final String? phone;
  final String? customerCode;
  final String amountEtb;
  final DateTime createdAt;
  final String? clientId;

  factory PendingEarn.capture({
    String? clientToken,
    String? phone,
    String? customerCode,
    required String amountEtb,
  }) {
    final payload = clientToken != null ? decodeJwtPayload(clientToken) : null;
    final subject = payload?['sub'];

    return PendingEarn(
      idempotencyKey: 'offline-${DateTime.now().microsecondsSinceEpoch}',
      clientToken: clientToken,
      phone: phone,
      customerCode: customerCode,
      amountEtb: amountEtb,
      createdAt: DateTime.now(),
      clientId: subject is String ? subject : null,
    );
  }

  /// Short label for the queue badge ("Client …1f2e", customerCode, or phone).
  String get clientLabel {
    if (clientId != null && clientId!.length >= 8) {
      return clientId!.substring(0, 8);
    }
    return customerCode ?? phone ?? '';
  }

  factory PendingEarn.fromJson(Map<String, dynamic> json) => PendingEarn(
        idempotencyKey: json['idempotencyKey'] as String,
        clientToken: json['clientToken'] as String?,
        phone: json['phone'] as String?,
        customerCode: json['customerCode'] as String?,
        amountEtb: json['amountEtb'] as String,
        createdAt: DateTime.parse(json['createdAt'] as String),
        clientId: json['clientId'] as String?,
      );

  Map<String, dynamic> toJson() => {
        'idempotencyKey': idempotencyKey,
        'clientToken': clientToken,
        'phone': phone,
        'customerCode': customerCode,
        'amountEtb': amountEtb,
        'createdAt': createdAt.toIso8601String(),
        'clientId': clientId,
      };
}
