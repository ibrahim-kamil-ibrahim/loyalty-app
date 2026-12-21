import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:screen_brightness/screen_brightness.dart';

import '../../../core/config/app_env.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/qr_controller.dart';

/// Identity QR for staff to scan.
///
/// - The token is refreshed every 90 s (it is valid for 120 s).
/// - The screen brightens the display while visible (reset on dispose).
class QrScreen extends ConsumerStatefulWidget {
  const QrScreen({super.key});

  @override
  ConsumerState<QrScreen> createState() => _QrScreenState();
}

class _QrScreenState extends ConsumerState<QrScreen> {
  Timer? _refreshTimer;
  Timer? _tickTimer;
  bool _boosted = false;

  @override
  void initState() {
    super.initState();
    unawaited(_boostBrightness());

    _refreshTimer = Timer.periodic(
      const Duration(seconds: AppEnv.qrRefreshSeconds),
      (_) => ref.read(qrControllerProvider.notifier).refresh(),
    );
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  Future<void> _boostBrightness() async {
    try {
      await ScreenBrightness().setApplicationScreenBrightness(1);
      _boosted = true;
    } catch (_) {
      // Plugin unavailable (desktop/tests): the QR still renders.
    }
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    _tickTimer?.cancel();
    if (_boosted) {
      unawaited(
        ScreenBrightness().resetApplicationScreenBrightness().catchError(
          (Object _) {},
        ),
      );
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final qr = ref.watch(qrControllerProvider);
    final token = qr.value;

    final secondsLeft = token == null
        ? AppEnv.qrRefreshSeconds
        : token.nextRefreshAt
              .difference(DateTime.now())
              .inSeconds
              .clamp(0, AppEnv.qrRefreshSeconds);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.qrTitle)),
      body: SafeArea(
        top: false,
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  l10n.qrHint,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.6),
                  ),
                ),
                const SizedBox(height: 20),
                if (token == null && qr.hasError)
                  ErrorView(
                    message: messageForError(context, qr.error!),
                    onRetry: () =>
                        ref.read(qrControllerProvider.notifier).refresh(),
                  )
                else if (token == null)
                  const Padding(
                    padding: EdgeInsets.all(40),
                    child: CircularProgressIndicator(),
                  )
                else
                  Container(
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(28),
                      border: Border.all(
                        color: AppColors.gold.withValues(alpha: 0.45),
                        width: 1.5,
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: AppColors.navy.withValues(alpha: 0.12),
                          blurRadius: 28,
                          offset: const Offset(0, 14),
                        ),
                      ],
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 20,
                            vertical: 14,
                          ),
                          decoration: const BoxDecoration(
                            gradient: LinearGradient(
                              colors: [AppColors.navy, AppColors.navySoft],
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                            ),
                            borderRadius: BorderRadius.vertical(
                              top: Radius.circular(26),
                            ),
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const BrandMark(size: 28, onDark: true),
                              const SizedBox(width: 10),
                              Text(
                                l10n.appTitle,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 16,
                                  letterSpacing: 0.2,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
                          child: QrImageView(
                            data: token.token,
                            version: QrVersions.auto,
                            size:
                                MediaQuery.sizeOf(context).width.clamp(0, 300) -
                                88,
                            backgroundColor: Colors.white,
                            eyeStyle: const QrEyeStyle(
                              eyeShape: QrEyeShape.square,
                              color: AppColors.navy,
                            ),
                            dataModuleStyle: const QrDataModuleStyle(
                              dataModuleShape: QrDataModuleShape.square,
                              color: AppColors.navy,
                            ),
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.fromLTRB(24, 0, 24, 18),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(999),
                            child: LinearProgressIndicator(
                              value: (secondsLeft / AppEnv.qrRefreshSeconds)
                                  .clamp(0.0, 1.0),
                              minHeight: 5,
                              backgroundColor: AppColors.navy.withValues(
                                alpha: 0.08,
                              ),
                              color: AppColors.gold,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                if (token != null) ...[
                  const SizedBox(height: 18),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.autorenew_rounded, size: 16),
                      const SizedBox(width: 6),
                      Text(
                        l10n.qrExpiresIn(secondsLeft),
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppColors.ink.withValues(alpha: 0.5),
                        ),
                      ),
                      const SizedBox(width: 14),
                      const Icon(Icons.brightness_high_rounded, size: 16),
                    ],
                  ),
                  if (qr.hasError) ...[
                    const SizedBox(height: 10),
                    Text(
                      l10n.qrRefreshError,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppColors.danger,
                      ),
                    ),
                    TextButton(
                      onPressed: () =>
                          ref.read(qrControllerProvider.notifier).refresh(),
                      child: Text(l10n.qrRetry),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
