import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/utils/phone.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../domain/staff_models.dart';

/// Full-screen camera for the client's identity QR.
///
/// On the first decoded barcode it stops handling and replaces this route with
/// the amount screen, keeping the whole earn flow under a few seconds.
class ClientScanScreen extends StatefulWidget {
  const ClientScanScreen({super.key});

  @override
  State<ClientScanScreen> createState() => _ClientScanScreenState();
}

class _ClientScanScreenState extends State<ClientScanScreen> {
  final _controller = MobileScannerController(detectionSpeed: DetectionSpeed.noDuplicates);
  bool _handled = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_handled) return;

    String? raw;
    for (final barcode in capture.barcodes) {
      if (barcode.rawValue != null && barcode.rawValue!.isNotEmpty) {
        raw = barcode.rawValue;
        break;
      }
    }
    if (raw == null) return;

    _handled = true;
    HapticFeedback.mediumImpact();
    context.pushReplacement('/staff/amount', extra: EarnTarget(clientToken: raw));
  }

  Future<void> _enterPhone() async {
    final l10n = AppLocalizations.of(context);
    var draft = '';
    String? error;

    EarnTarget? parseTarget(String raw) {
      final upper = normalizeCustomerCode(raw);
      if (customerCodePattern.hasMatch(upper)) {
        return EarnTarget(customerCode: upper);
      }
      final normalized = normalizePhone(raw);
      if (ethiopianPhonePattern.hasMatch(normalized)) {
        return EarnTarget(phone: normalized);
      }
      return null;
    }

    final target = await showDialog<EarnTarget>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.staffEnterPhoneTitle),
          content: TextField(
            autofocus: true,
            keyboardType: TextInputType.text,
            textCapitalization: TextCapitalization.characters,
            onChanged: (value) => draft = value,
            decoration: InputDecoration(
              labelText: '${l10n.phoneLabel} / ID',
              hintText: '0911234567 / HH-AA001',
              errorText: error,
              prefixIcon: const Icon(Icons.badge_outlined),
            ),
            onSubmitted: (_) {
              final parsed = parseTarget(draft);
              if (parsed == null) {
                setDialogState(() => error = l10n.phoneInvalid);
                return;
              }
              Navigator.of(dialogContext).pop(parsed);
            },
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              onPressed: () {
                final parsed = parseTarget(draft);
                if (parsed == null) {
                  setDialogState(() => error = l10n.phoneInvalid);
                  return;
                }
                Navigator.of(dialogContext).pop(parsed);
              },
              child: Text(l10n.commonContinue),
            ),
          ],
        ),
      ),
    );

    if (target != null && mounted) {
      _handled = true;
      HapticFeedback.mediumImpact();
      context.pushReplacement('/staff/amount', extra: target);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text(l10n.staffScanClient),
      ),
      body: Stack(
        children: [
          MobileScanner(
            controller: _controller,
            onDetect: _onDetect,
            fit: BoxFit.cover,
            errorBuilder: (context, error) => Center(
              child: Padding(
                padding: const EdgeInsets.all(28),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.no_photography_outlined, color: Colors.white54, size: 44),
                    const SizedBox(height: 12),
                    Text(
                      l10n.staffCameraError,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      l10n.staffCameraErrorBody,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white60, fontSize: 13),
                    ),
                    const SizedBox(height: 16),
                    FilledButton.icon(
                      onPressed: _enterPhone,
                      icon: const Icon(Icons.phone_iphone_rounded),
                      label: Text(l10n.staffEnterPhoneInstead),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      onPressed: () => context.pop(),
                      style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                      child: Text(l10n.commonClose),
                    ),
                  ],
                ),
              ),
            ),
          ),
          IgnorePointer(
            child: Center(
              child: Container(
                width: 260,
                height: 260,
                decoration: BoxDecoration(
                  border: Border.all(color: AppColors.gold, width: 3),
                  borderRadius: BorderRadius.circular(28),
                ),
              ),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 36,
            child: Column(
              children: [
                Text(
                  l10n.staffScanHint,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white70, fontSize: 13),
                ),
                const SizedBox(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    IconButton.filledTonal(
                      tooltip: l10n.staffTorch,
                      onPressed: () => _controller.toggleTorch(),
                      icon: const Icon(Icons.flashlight_on_rounded),
                    ),
                    const SizedBox(width: 12),
                    FilledButton.tonalIcon(
                      onPressed: _enterPhone,
                      icon: const Icon(Icons.phone_iphone_rounded),
                      label: Text(l10n.staffEnterPhoneInstead),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
