import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_design.dart';
import '../../l10n/generated/app_localizations.dart';
import 'app_lock_controller.dart';

/// Step-up authorization shown after the user taps **Confirm** on a coin
/// transfer. The transfer is only sent after a valid 4-digit PIN or a
/// fingerprint verification succeeds. If no PIN exists yet, the user creates
/// one first (fingerprint can still be used when available).
Future<bool> authorizeCoinTransfer(BuildContext context, WidgetRef ref) async {
  final result = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    isDismissible: false,
    enableDrag: false,
    builder: (_) => const CoinTransferAuthSheet(),
  );
  return result == true;
}

class CoinTransferAuthSheet extends ConsumerStatefulWidget {
  const CoinTransferAuthSheet({super.key});

  @override
  ConsumerState<CoinTransferAuthSheet> createState() => _CoinTransferAuthSheetState();
}

enum _AuthMode { verify, setupNew, setupConfirm }

class _CoinTransferAuthSheetState extends ConsumerState<CoinTransferAuthSheet> {
  String _pin = '';
  String? _firstPin;
  _AuthMode _mode = _AuthMode.verify;
  String? _error;
  bool _checking = false;
  bool _initialized = false;
  bool _promptedBiometric = false;

  void _syncFromLock(AppLockState lock) {
    if (_initialized || !lock.initialized) return;
    _initialized = true;
    _mode = lock.hasPin ? _AuthMode.verify : _AuthMode.setupNew;
  }

  Future<void> _biometric() async {
    if (_checking) return;
    final l10n = AppLocalizations.of(context);
    final lock = ref.read(appLockControllerProvider);
    if (!lock.biometricAvailable) {
      setState(() => _error = l10n.transferAuthFailed);
      return;
    }
    setState(() {
      _checking = true;
      _error = null;
    });
    final ok = await ref
        .read(appLockControllerProvider.notifier)
        .authorizeWithBiometric(l10n.transferAuthBiometricReason);
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      HapticFeedback.heavyImpact();
      setState(() {
        _checking = false;
        _error = l10n.transferAuthFailed;
      });
    }
  }

  Future<void> _onDigit(String digit) async {
    if (_checking || _pin.length >= 4) return;
    HapticFeedback.selectionClick();
    setState(() {
      _pin += digit;
      _error = null;
    });
    if (_pin.length < 4) return;
    await _completeEntry();
  }

  Future<void> _completeEntry() async {
    final l10n = AppLocalizations.of(context);
    final notifier = ref.read(appLockControllerProvider.notifier);
    setState(() => _checking = true);

    if (_mode == _AuthMode.verify) {
      final ok = await notifier.verifyPin(_pin);
      if (!mounted) return;
      if (ok) {
        Navigator.of(context).pop(true);
        return;
      }
      HapticFeedback.heavyImpact();
      setState(() {
        _pin = '';
        _checking = false;
        _error = l10n.appLockWrongPin;
      });
      return;
    }

    if (_mode == _AuthMode.setupNew) {
      setState(() {
        _firstPin = _pin;
        _pin = '';
        _checking = false;
        _error = null;
        _mode = _AuthMode.setupConfirm;
      });
      return;
    }

    // setupConfirm
    if (_pin == _firstPin) {
      await notifier.setPin(_pin);
      if (!mounted) return;
      Navigator.of(context).pop(true);
      return;
    }
    HapticFeedback.heavyImpact();
    setState(() {
      _pin = '';
      _firstPin = null;
      _checking = false;
      _mode = _AuthMode.setupNew;
      _error = l10n.transferAuthPinMismatch;
    });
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
    final lock = ref.watch(appLockControllerProvider);

    _syncFromLock(lock);
    if (lock.initialized &&
        !_promptedBiometric &&
        lock.biometricEnabled &&
        lock.biometricAvailable) {
      _promptedBiometric = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _biometric();
      });
    }

    if (!lock.initialized) {
      return const SafeArea(
        child: SizedBox(
          height: 220,
          child: Center(child: CircularProgressIndicator()),
        ),
      );
    }

    final title = switch (_mode) {
      _AuthMode.verify => l10n.transferAuthPinTitle,
      _AuthMode.setupNew => l10n.transferAuthSetupTitle,
      _AuthMode.setupConfirm => l10n.transferAuthConfirmTitle,
    };
    final subtitle = _mode == _AuthMode.setupNew
        ? l10n.transferAuthSetupBody
        : l10n.transferAuthSubtitle;

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          24,
          14,
          24,
          20 + MediaQuery.of(context).viewInsets.bottom,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 42,
                height: 4,
                decoration: BoxDecoration(
                  color: theme.colorScheme.outline.withValues(alpha: 0.5),
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
              const SizedBox(height: 18),
              Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(
                  color: AppPalette.lavender,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  _mode == _AuthMode.verify
                      ? Icons.lock_outline_rounded
                      : Icons.pin_outlined,
                  color: AppPalette.primary,
                  size: 28,
                ),
              ),
              const SizedBox(height: 14),
              Text(
                title,
                textAlign: TextAlign.center,
                style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 6),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
                ),
              ),
              const SizedBox(height: 20),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(4, (index) {
                  final filled = index < _pin.length;
                  return Container(
                    margin: const EdgeInsets.symmetric(horizontal: 9),
                    width: 15,
                    height: 15,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: filled ? AppPalette.primary : Colors.transparent,
                      border: Border.all(
                        color: _error != null
                            ? AppPalette.danger
                            : AppPalette.primary.withValues(alpha: 0.4),
                        width: 2,
                      ),
                    ),
                  );
                }),
              ),
              const SizedBox(height: 10),
              SizedBox(
                height: 22,
                child: _error != null
                    ? Text(
                        _error!,
                        textAlign: TextAlign.center,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppPalette.danger,
                          fontWeight: FontWeight.w600,
                        ),
                      )
                    : null,
              ),
              const SizedBox(height: 6),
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
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            for (final d in row)
                              _PinKey(label: d, onTap: () => _onDigit(d)),
                          ],
                        ),
                      ),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        if (lock.biometricAvailable)
                          _PinIconKey(
                            icon: Icons.fingerprint_rounded,
                            tooltip: l10n.transferAuthUseFingerprint,
                            onTap: _biometric,
                          )
                        else
                          const SizedBox(width: 72, height: 58),
                        _PinKey(label: '0', onTap: () => _onDigit('0')),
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
              const SizedBox(height: 6),
              if (lock.biometricAvailable)
                TextButton.icon(
                  onPressed: _checking ? null : _biometric,
                  icon: const Icon(Icons.fingerprint_rounded, size: 18),
                  label: Text(l10n.transferAuthUseFingerprint),
                ),
              TextButton(
                onPressed: _checking ? null : () => Navigator.of(context).pop(false),
                child: Text(l10n.commonCancel),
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
      height: 58,
      child: OutlinedButton(
        onPressed: onTap,
        style: OutlinedButton.styleFrom(
          padding: EdgeInsets.zero,
          minimumSize: const Size(72, 58),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        ),
        child: Text(
          label,
          style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w700),
        ),
      ),
    );
  }
}

class _PinIconKey extends StatelessWidget {
  const _PinIconKey({required this.icon, required this.tooltip, required this.onTap});

  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 72,
      height: 58,
      child: IconButton(
        tooltip: tooltip,
        onPressed: onTap,
        icon: Icon(icon, size: 27),
      ),
    );
  }
}
