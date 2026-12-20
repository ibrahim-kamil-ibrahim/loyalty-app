import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../../core/theme/app_theme.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/staff_controllers.dart';
import 'staff_widgets.dart';

/// Scan the client's redemption QR or type the code.
///
/// Redemptions need internet (the API deducts coins atomically on confirm);
/// offline the screen explains why instead of letting the cashier try.
class VerifyRedemptionScreen extends ConsumerStatefulWidget {
  const VerifyRedemptionScreen({super.key});

  @override
  ConsumerState<VerifyRedemptionScreen> createState() => _VerifyRedemptionScreenState();
}

class _VerifyRedemptionScreenState extends ConsumerState<VerifyRedemptionScreen> {
  final _code = TextEditingController();
  final _scanner = MobileScannerController(detectionSpeed: DetectionSpeed.noDuplicates);
  bool _handled = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    _scanner.dispose();
    super.dispose();
  }

  Future<void> _open(String raw) async {
    final l10n = AppLocalizations.of(context);
    final code = raw.trim().toUpperCase();

    if (code.length < 6) {
      setState(() => _error = l10n.staffCodeInvalid);
      return;
    }

    if (ref.read(onlineProvider).value != true) {
      setState(() => _error = '${l10n.staffRedeemOfflineTitle}. ${l10n.staffRedeemOfflineBody}');
      return;
    }

    HapticFeedback.mediumImpact();
    await context.push('/staff/redemption/$code');
    if (mounted) {
      _code.clear();
      _handled = false;
      setState(() => _error = null);
    }
  }

  void _onDetect(BarcodeCapture capture) {
    if (_handled) return;
    for (final barcode in capture.barcodes) {
      final raw = barcode.rawValue;
      if (raw != null && raw.isNotEmpty) {
        _handled = true;
        unawaited(_open(raw));
        return;
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final online = ref.watch(onlineProvider).value ?? true;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.staffVerifyTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        children: [
          if (!online) ...[
            OfflineBanner(message: l10n.staffRedeemOfflineTitle),
            const SizedBox(height: 10),
            Text(
              l10n.staffRedeemOfflineBody,
              style: TextStyle(
                fontSize: 13,
                color: AppColors.ink.withValues(alpha: 0.6),
                height: 1.45,
              ),
            ),
            const SizedBox(height: 14),
          ],
          ClipRRect(
            borderRadius: BorderRadius.circular(20),
            child: SizedBox(
              height: 280,
              child: MobileScanner(
                controller: _scanner,
                onDetect: _onDetect,
                errorBuilder: (context, error) => Container(
                  color: AppColors.navy,
                  alignment: Alignment.center,
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.no_photography_outlined, color: Colors.white54, size: 36),
                      const SizedBox(height: 8),
                      Text(
                        l10n.staffCameraError,
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        l10n.staffCameraErrorBody,
                        textAlign: TextAlign.center,
                        style: const TextStyle(color: Colors.white60, fontSize: 12),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),
          Text(
            l10n.staffCodeLabel,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  color: AppColors.navy,
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _code,
            textCapitalization: TextCapitalization.characters,
            decoration: InputDecoration(
              hintText: l10n.staffCodeHint,
              errorText: _error,
              prefixIcon: const Icon(Icons.qr_code_rounded),
            ),
            onSubmitted: (value) => unawaited(_open(value)),
          ),
          const SizedBox(height: 14),
          SizedBox(
            height: 60,
            child: FilledButton.icon(
              onPressed: () => unawaited(_open(_code.text)),
              icon: const Icon(Icons.check_circle_outline_rounded, size: 24),
              label: Text(
                l10n.staffVerifyButton,
                style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
              ),
            ),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => context.push('/staff/phone-redeem'),
            icon: const Icon(Icons.phone_iphone_rounded),
            label: Text(l10n.staffCustomerNoApp),
          ),
        ],
      ),
    );
  }
}
