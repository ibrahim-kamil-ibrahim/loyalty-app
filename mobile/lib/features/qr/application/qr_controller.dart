import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/qr_repository.dart';

/// Identity QR token. The screen owning the 90-second timer calls [refresh];
/// the provider itself is not auto-disposed so a quick navigation away and
/// back reuses the current token.
class QrController extends AsyncNotifier<QrTokenState> {
  @override
  Future<QrTokenState> build() async {
    final token = await ref.read(qrRepositoryProvider).fetch();
    return QrTokenState(token.token, token.expiresIn, token.issuedAt);
  }

  Future<void> refresh() async {
    state = await AsyncValue.guard(() async {
      final token = await ref.read(qrRepositoryProvider).fetch();
      return QrTokenState(token.token, token.expiresIn, token.issuedAt);
    });
  }
}

class QrTokenState {
  const QrTokenState(this.token, this.expiresIn, this.issuedAt);

  final String token;
  final int expiresIn;
  final DateTime issuedAt;

  DateTime get nextRefreshAt => issuedAt.add(const Duration(seconds: 90));
}

final qrControllerProvider =
    AsyncNotifierProvider<QrController, QrTokenState>(QrController.new);
