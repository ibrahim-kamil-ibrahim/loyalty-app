import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/theme/theme_mode_controller.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/application/locale_controller.dart';
import 'widgets/owner_widgets.dart';

class OwnerSettingsScreen extends ConsumerWidget {
  const OwnerSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final user = ref.watch(authControllerProvider).value;
    final locale = ref.watch(localeControllerProvider);
    final themeMode = ref.watch(themeModeControllerProvider);

    Future<void> signOut() async {
      final ok = await ownerConfirm(
        context,
        title: l10n.profileLogout,
        message: l10n.ownerSignOutConfirm,
        confirmLabel: l10n.profileLogout,
        cancelLabel: l10n.commonCancel,
      );
      if (ok) {
        await ref.read(authControllerProvider.notifier).logout();
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerSettingsTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          OwnerSectionTitle(l10n.ownerAccount),
          OwnerCard(
            child: Column(
              children: [
                Row(
                  children: [
                    Container(
                      width: 48,
                      height: 48,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        gradient: AppGradients.ctaLinear,
                        shape: BoxShape.circle,
                      ),
                      child: Text(
                        (user?.fullName?.isNotEmpty == true
                                ? user!.fullName![0]
                                : (user?.email?.isNotEmpty == true ? user!.email![0] : 'O'))
                            .toUpperCase(),
                        style: theme.textTheme.titleMedium?.copyWith(
                          color: Colors.white,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            user?.fullName ?? l10n.ownerAccount,
                            style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          if (user?.email != null) Text(user!.email!, style: theme.textTheme.bodySmall),
                          Text(
                            OwnerFormat.phone(user?.phone),
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          OwnerSectionTitle(l10n.ownerLanguage),
          OwnerCard(
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final option in [
                  ('en', 'English'),
                  ('am', 'አማርኛ'),
                  ('om', 'Afaan Oromoo'),
                  ('so', 'Somali'),
                ])
                  ChoiceChip(
                    label: Text(option.$2),
                    selected: (locale?.languageCode ?? 'en') == option.$1,
                    onSelected: (_) => ref
                        .read(localeControllerProvider.notifier)
                        .setLocale(Locale(option.$1)),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          OwnerSectionTitle(l10n.themeSection),
          OwnerCard(
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final option in [
                  (ThemeMode.system, l10n.themeSystem, Icons.brightness_auto_rounded),
                  (ThemeMode.light, l10n.themeLight, Icons.light_mode_outlined),
                  (ThemeMode.dark, l10n.themeDark, Icons.dark_mode_outlined),
                ])
                  ChoiceChip(
                    avatar: Icon(option.$3, size: 16),
                    label: Text(option.$2),
                    selected: themeMode == option.$1,
                    onSelected: (_) => ref
                        .read(themeModeControllerProvider.notifier)
                        .setThemeMode(option.$1),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          OwnerSectionTitle(l10n.ownerSmartPaymentRewards),
          OwnerActionTile(
            icon: Icons.tune_rounded,
            title: l10n.ownerPaymentSettings,
            subtitle: l10n.ownerPaymentNoteSecure,
            onTap: () => context.push('/owner/payment-settings'),
          ),
          const SizedBox(height: 18),
          OwnerActionTile(
            icon: Icons.logout_rounded,
            title: l10n.profileLogout,
            onTap: signOut,
          ),
          const SizedBox(height: 18),
          Center(
            child: Text(
              '${l10n.ownerAppVersion} · WAFA Owner 0.1.0',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.45),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
