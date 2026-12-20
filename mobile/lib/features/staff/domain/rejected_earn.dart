/// An offline earn the server permanently rejected at sync time (e.g. it fell
/// below a coin limit, or expired beyond the QR grace window). It is kept — and
/// only dismissed explicitly — so staff can see WHY it was not awarded instead
/// of it disappearing silently from the pending badge.
class RejectedEarn {
  const RejectedEarn({
    required this.idempotencyKey,
    required this.amountEtb,
    required this.rejectedAt,
    required this.code,
    required this.message,
    this.clientId,
  });

  final String idempotencyKey;
  final String amountEtb;
  final DateTime rejectedAt;

  /// Stable server error code (e.g. `EARN_WALLET_FULL`); drives the localised reason.
  final String code;

  /// The server's message, shown as a fallback when the code is unknown.
  final String message;

  final String? clientId;

  /// Short label for the list ("Client …1f2e").
  String get clientLabel => clientId == null ? '' : clientId!.substring(0, 8);

  factory RejectedEarn.fromJson(Map<String, dynamic> json) => RejectedEarn(
        idempotencyKey: json['idempotencyKey'] as String,
        amountEtb: json['amountEtb'] as String,
        rejectedAt: DateTime.parse(json['rejectedAt'] as String),
        code: json['code'] as String? ?? '',
        message: json['message'] as String? ?? '',
        clientId: json['clientId'] as String?,
      );

  Map<String, dynamic> toJson() => {
        'idempotencyKey': idempotencyKey,
        'amountEtb': amountEtb,
        'rejectedAt': rejectedAt.toIso8601String(),
        'code': code,
        'message': message,
        'clientId': clientId,
      };
}
