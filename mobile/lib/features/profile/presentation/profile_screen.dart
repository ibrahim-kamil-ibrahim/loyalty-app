import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/application/locale_controller.dart';

/// Account, language, sign-out and account deletion.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  Future<void> _confirmLogout(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.logoutTitle),
        content: Text(l10n.logoutBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.commonConfirm),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      await ref.read(authControllerProvider.notifier).logout();
    }
  }

  /// Danger-zone delete: explains the anonymization, re-proves ownership with
  /// the password (required by POST /me/delete), then signs out locally.
  /// Failures keep the dialog open and show the real server reason.
  Future<void> _confirmDelete(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    // The TextField owns its own controller (disposed with the dialog route),
    // so only the latest text is tracked from here.
    var password = '';
    String? error;
    var loading = false;

    await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setState) {
          Future<void> submit() async {
            if (password.isEmpty) {
              setState(() => error = l10n.profileDeletePasswordRequired);
              return;
            }

            setState(() {
              loading = true;
              error = null;
            });
            try {
              await ref
                  .read(authControllerProvider.notifier)
                  .deleteAccount(password: password);
              if (dialogContext.mounted) Navigator.of(dialogContext).pop(true);
            } on ApiException catch (exception) {
              if (dialogContext.mounted) {
                setState(() {
                  loading = false;
                  error = exception.message;
                });
              }
            } catch (_) {
              if (dialogContext.mounted) {
                setState(() {
                  loading = false;
                  error = l10n.errorUnexpected;
                });
              }
            }
          }

          return AlertDialog(
            title: Text(l10n.profileDeleteTitle),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l10n.profileDeleteBody),
                const SizedBox(height: 16),
                TextField(
                  obscureText: true,
                  enabled: !loading,
                  onChanged: (value) => password = value,
                  decoration: InputDecoration(
                    labelText: l10n.passwordLabel,
                    helperText: l10n.profileDeletePasswordHint,
                    errorText: error,
                  ),
                  onSubmitted: (_) => submit(),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed:
                    loading ? null : () => Navigator.of(dialogContext).pop(false),
                child: Text(l10n.commonCancel),
              ),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.danger,
                  foregroundColor: Colors.white,
                ),
                onPressed: loading ? null : submit,
                child: loading
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(l10n.profileDeleteSubmit),
              ),
            ],
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final user = ref.watch(authControllerProvider).value;
    final locale = ref.watch(localeControllerProvider) ?? Localizations.localeOf(context);

    final languages = [
      (code: 'en', label: 'English'),
      (code: 'am', label: 'አማርኛ'),
      (code: 'om', label: 'Afaan Oromoo'),
    ];

    final fullName = user?.fullName?.trim();
    final hasName = fullName != null && fullName.isNotEmpty;
    final secondary = [
      if (hasName) user!.phone,
      if (user?.role != null) _roleLabel(l10n, user!.role),
    ].join(' · ');

    return Scaffold(
      appBar: AppBar(title: Text(l10n.profileTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
        children: [
          AppCard(
            child: Row(
              children: [
                Container(
                  width: 56,
                  height: 56,
                  alignment: Alignment.center,
                  decoration: const BoxDecoration(
                    color: AppColors.navy,
                    shape: BoxShape.circle,
                  ),
                  child: Text(
                    (hasName ? fullName : (user?.phone ?? '?')).substring(0, 1).toUpperCase(),
                    style: const TextStyle(
                      color: AppColors.gold,
                      fontSize: 22,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        hasName ? fullName : user?.phone ?? '—',
                        style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        secondary,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppColors.ink.withValues(alpha: 0.5),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.profileLanguage),
          AppCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                for (final language in languages)
                  ListTile(
                    title: Text(language.label),
                    trailing: locale.languageCode == language.code
                        ? const Icon(Icons.check_circle_rounded, color: AppColors.success)
                        : Icon(
                            Icons.circle_outlined,
                            color: AppColors.navy.withValues(alpha: 0.25),
                          ),
                    onTap: () => ref
                        .read(localeControllerProvider.notifier)
                        .setLocale(Locale(language.code)),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.profileSettings),
          AppCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.info_outline_rounded),
                  title: Text(l10n.appTitle),
                  subtitle: const Text('v0.1.0'),
                ),
                ListTile(
                  leading: const Icon(Icons.logout_rounded, color: AppColors.danger),
                  title: Text(
                    l10n.profileLogout,
                    style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600),
                  ),
                  onTap: () => _confirmLogout(context, ref),
                ),
                ListTile(
                  leading: const Icon(Icons.delete_forever_outlined, color: AppColors.danger),
                  title: Text(
                    l10n.profileDeleteAccount,
                    style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600),
                  ),
                  onTap: () => _confirmDelete(context, ref),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static String _roleLabel(AppLocalizations l10n, Object role) {
    final name = role.toString().split('.').last;
    return switch (name) {
      'staff' => l10n.profileRoleStaff,
      _ => l10n.profileRoleClient,
    };
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8, left: 4),
      child: Text(
        title.toUpperCase(),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
              letterSpacing: 1.2,
              fontWeight: FontWeight.w700,
              color: AppColors.ink.withValues(alpha: 0.45),
            ),
      ),
    );
  }
}
