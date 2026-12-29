import 'package:flutter_riverpod/flutter_riverpod.dart';

/// In-memory handoff from the Android share/role gate to PaymentScanScreen.
/// Raw shared text and image paths are never persisted to prefs or outbox.
class PendingScanRequest {
  const PendingScanRequest({
    required this.id,
    required this.kind,
    required this.source,
    this.text,
    this.imagePath,
  });

  final String id;

  /// text | image
  final String kind;

  /// SHARE | PASTE
  final String source;
  final String? text;
  final String? imagePath;
}

class PendingScanRequestController extends Notifier<PendingScanRequest?> {
  @override
  PendingScanRequest? build() => null;

  void set(PendingScanRequest? request) => state = request;

  PendingScanRequest? take() {
    final current = state;
    state = null;
    return current;
  }
}

final pendingScanRequestProvider =
    NotifierProvider<PendingScanRequestController, PendingScanRequest?>(
  PendingScanRequestController.new,
);
