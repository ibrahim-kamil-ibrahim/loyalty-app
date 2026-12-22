import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'app_lock_controller.dart';

/// Observes app lifecycle and overlays a PIN / biometric unlock screen when
/// the user returns to the app and App Lock is enabled.
class AppLockHost extends ConsumerStatefulWidget {
  const AppLockHost({super.key, required this.child});

  final Widget? child;

  @override
  ConsumerState<AppLockHost> createState() => _AppLockHostState();
}

class _AppLockHostState extends ConsumerState<AppLockHost>
    with WidgetsBindingObserver {
  bool _wasBackgrounded = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden) {
      _wasBackgrounded = true;
    } else if (state == AppLifecycleState.resumed && _wasBackgrounded) {
      _wasBackgrounded = false;
      ref.read(appLockControllerProvider.notifier).lockIfEnabled();
    }
  }

  @override
  Widget build(BuildContext context) {
    final lockState = ref.watch(appLockControllerProvider);
    final authValue = ref.watch(authControllerProvider);
    final showLock =
        lockState.locked && authValue.asData?.value != null;

    return Stack(
      children: [
        if (widget.child != null)
          Positioned.fill(child: widget.child!),
        if (showLock) const Positioned.fill(child: _AppLockOverlay()),
      ],
    );
  }
}

class _AppLockOverlay extends ConsumerStatefulWidget {
  const _AppLockOverlay();

  @override
  ConsumerState<_AppLockOverlay> createState() => _AppLockOverlayState();
}

class _AppLockOverlayState extends ConsumerState<_AppLockOverlay> {
  String _pin = '';
  String? _error;
  bool _checking = false;
  bool _promptedBiometric = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_promptedBiometric) {
      _promptedBiometric = true;
      final lockState = ref.read(appLockControllerProvider);
      if (lockState.biometricEnabled && lockState.biometricAvailable) {
        final reason = AppLocalizations.of(context).appLockBiometricPrompt;
        Future.microtask(
          () => ref
              .read(appLockControllerProvider.notifier)
              .unlockWithBiometric(reason),
        );
      }
    }
  }

  Future<void> _tapDigit(String digit) async {
    if (_checking || _pin.length >= 4) return;
    HapticFeedback.selectionClick();
    setState(() {
      _pin += digit;
      _error = null;
    });
    if (_pin.length == 4) {
      setState(() => _checking = true);
      final ok = await ref
          .read(appLockControllerProvider.notifier)
          .verifyPin(_pin);
      if (!mounted) return;
      if (!ok) {
        HapticFeedback.heavyImpact();
        setState(() {
          _pin = '';
          _checking = false;
          _error = AppLocalizations.of(context).appLockWrongPin;
        });
      }
    }
  }

  void _backspace() {
    if (_checking || _pin.isEmpty) return;
    HapticFeedback.selectionClick();
    setState(() {
      _pin = _pin.substring(0, _pin.length - 1);
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final lockState = ref.watch(appLockControllerProvider);

    return Material(
      color: theme.scaffoldBackgroundColor,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 24),
          child: Column(
            children: [
              const Spacer(),
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(
                  color: AppColors.navy.withValues(alpha: 0.1),
                  shape: BoxShape.circle,
                ),
                child: const Icon(
                  Icons.lock_outline_rounded,
                  size: 32,
                  color: AppColors.navy,
                ),
              ),
              const SizedBox(height: 18),
              Text(
                l10n.appLockTitle,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                l10n.appLockEnterPin,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 28),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(4, (index) {
                  final filled = index < _pin.length;
                  return Container(
                    margin: const EdgeInsets.symmetric(horizontal: 10),
                    width: 16,
                    height: 16,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: filled ? AppColors.navy : Colors.transparent,
                      border: Border.all(
                        color: _error != null
                            ? AppColors.danger
                            : AppColors.navy.withValues(alpha: 0.4),
                        width: 2,
                      ),
                    ),
                  );
                }),
              ),
              const SizedBox(height: 16),
              SizedBox(
                height: 22,
                child: _error != null
                    ? Text(
                        _error!,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppColors.danger,
                          fontWeight: FontWeight.w600,
                        ),
                      )
                    : null,
              ),
              const SizedBox(height: 16),
              SizedBox(
                width: 270,
                child: Column(
                  children: [
                    for (final row in const [
                      ['1', '2', '3'],
                      ['4', '5', '6'],
                      ['7', '8', '9'],
                    ])
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            for (final d in row)
                              _PinKey(label: d, onTap: () => _tapDigit(d)),
                          ],
                        ),
                      ),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        if (lockState.biometricEnabled &&
                            lockState.biometricAvailable)
                          _PinIconKey(
                            icon: Icons.fingerprint_rounded,
                            tooltip: l10n.appLockUseBiometric,
                            onTap: () => ref
                                .read(appLockControllerProvider.notifier)
                                .unlockWithBiometric(
                                  l10n.appLockBiometricPrompt,
                                ),
                          )
                        else
                          const SizedBox(width: 72, height: 60),
                        _PinKey(label: '0', onTap: () => _tapDigit('0')),
                        _PinIconKey(
                          icon: Icons.backspace_outlined,
                          tooltip: l10n.commonClose,
                          onTap: _backspace,
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const Spacer(),
              TextButton(
                onPressed: () =>
                    ref.read(authControllerProvider.notifier).logout(),
                child: Text(l10n.profileLogout),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PinKey extends StatelessWidget {
  const _PinKey({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 72,
      height: 60,
      child: OutlinedButton(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
        ),
        child: Text(
          label,
          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}

class _PinIconKey extends StatelessWidget {
  const _PinIconKey({
    required this.icon,
    required this.tooltip,
    required this.onTap,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 72,
      height: 60,
      child: IconButton(
        tooltip: tooltip,
        onPressed: onTap,
        icon: Icon(icon, size: 28),
      ),
    );
  }
}
