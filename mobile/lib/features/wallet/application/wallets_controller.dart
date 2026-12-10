import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/wallet_repository.dart';

class WalletsController extends AsyncNotifier<WalletSnapshot> {
  @override
  Future<WalletSnapshot> build() => ref.read(walletRepositoryProvider).fetch();

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => ref.read(walletRepositoryProvider).fetch());
  }
}

final walletsControllerProvider =
    AsyncNotifierProvider<WalletsController, WalletSnapshot>(WalletsController.new);
