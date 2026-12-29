import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_payment_controller.dart';

/// Bottom-navigation shell for the five owner primary sections.
class OwnerShell extends ConsumerStatefulWidget {
  const OwnerShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  ConsumerState<OwnerShell> createState() => _OwnerShellState();
}

class _OwnerShellState extends ConsumerState<OwnerShell> {
  AppLifecycleListener? _lifecycle;
  Timer? _smsPoll;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () => _drain(),
    );
    // Native SmsReceiver queues incoming payment SMS; drain while the owner
    // app is open so detected payments are uploaded/rewarded automatically.
    _smsPoll = Timer.periodic(const Duration(seconds: 4), (_) => _drain());
    WidgetsBinding.instance.addPostFrameCallback((_) => _drain());
  }

  Future<void> _drain() async {
    try {
      await ref.read(ownerPaymentControllerProvider.future);
      await ref.read(ownerPaymentControllerProvider.notifier).refreshPermissionStatus();
      await ref.read(ownerPaymentControllerProvider.notifier).drainIncoming();
    } catch (_) {
      // Background drain issues never block navigation.
    }
  }

  @override
  void dispose() {
    _smsPoll?.cancel();
    _lifecycle?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    ref.listen<AsyncValue<bool>>(ownerOnlineProvider, (previous, next) {
      if (next.value == true && previous?.value != true) _drain();
    });

    return Scaffold(
      body: widget.navigationShell,
      bottomNavigationBar: Container(
        decoration: BoxDecoration(
          color: theme.colorScheme.surface,
          border: Border(
            top: BorderSide(color: theme.colorScheme.outline.withValues(alpha: 0.5)),
          ),
        ),
        child: NavigationBar(
          selectedIndex: widget.navigationShell.currentIndex,
          onDestinationSelected: (index) => widget.navigationShell.goBranch(
            index,
            initialLocation: index == widget.navigationShell.currentIndex,
          ),
          destinations: [
            NavigationDestination(
              icon: const Icon(Icons.dashboard_outlined),
              selectedIcon: const Icon(Icons.dashboard_rounded),
              label: l10n.ownerNavHome,
            ),
            NavigationDestination(
              icon: const Icon(Icons.payments_outlined),
              selectedIcon: const Icon(Icons.payments_rounded),
              label: l10n.ownerNavPayments,
            ),
            NavigationDestination(
              icon: const Icon(Icons.people_outline_rounded),
              selectedIcon: const Icon(Icons.people_rounded),
              label: l10n.ownerNavCustomers,
            ),
            NavigationDestination(
              icon: const Icon(Icons.bar_chart_outlined),
              selectedIcon: const Icon(Icons.bar_chart_rounded),
              label: l10n.ownerNavReports,
            ),
            NavigationDestination(
              icon: const Icon(Icons.grid_view_outlined),
              selectedIcon: const Icon(Icons.grid_view_rounded),
              label: l10n.ownerNavMore,
            ),
          ],
        ),
      ),
    );
  }
}
