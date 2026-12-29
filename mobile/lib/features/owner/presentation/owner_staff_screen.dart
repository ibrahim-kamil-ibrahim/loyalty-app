import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/utils/phone.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerStaffScreen extends ConsumerStatefulWidget {
  const OwnerStaffScreen({super.key});

  @override
  ConsumerState<OwnerStaffScreen> createState() => _OwnerStaffScreenState();
}

class _OwnerStaffScreenState extends ConsumerState<OwnerStaffScreen> {
  bool _busy = false;

  Future<void> _showPassword(String title, String password) async {
    final l10n = AppLocalizations.of(context);
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(title),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.ownerTempPasswordBody),
            const SizedBox(height: 12),
            SelectableText(
              password,
              style: Theme.of(dialogContext).textTheme.titleLarge?.copyWith(
                    fontWeight: FontWeight.w800,
                    letterSpacing: 1,
                  ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () async {
              await copyToClipboard(dialogContext, password, l10n.ownerCopied);
            },
            child: Text(l10n.ownerCopy),
          ),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: Text(l10n.commonClose),
          ),
        ],
      ),
    );
  }

  Future<void> _addStaff() async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final phone = TextEditingController();
    final email = TextEditingController();
    var language = 'EN';
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.ownerAddStaff),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  autofocus: true,
                  decoration: InputDecoration(labelText: l10n.phoneLabel),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: email,
                  keyboardType: TextInputType.emailAddress,
                  decoration: InputDecoration(labelText: l10n.ownerEmailOptional),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: language,
                  decoration: InputDecoration(labelText: l10n.ownerLanguageField),
                  items: const ['EN', 'AM', 'OM', 'SO']
                      .map((code) => DropdownMenuItem(value: code, child: Text(code)))
                      .toList(),
                  onChanged: (value) => setDialogState(() => language = value ?? 'EN'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: Text(l10n.ownerAdd),
            ),
          ],
        ),
      ),
    );
    final phoneValue = normalizePhone(phone.text.trim());
    final emailValue = email.text.trim();
    phone.dispose();
    email.dispose();
    if (submitted != true || !mounted || phoneValue.isEmpty) return;
    setState(() => _busy = true);
    try {
      final created = await ref.read(ownerApiProvider).createStaff(businessId, {
        'phone': phoneValue,
        if (emailValue.isNotEmpty) 'email': emailValue,
        'language': language,
      });
      ref.read(ownerRefreshProvider.notifier).state++;
      if (mounted) {
        await _showPassword(l10n.ownerTempPasswordTitle, created.temporaryPassword);
      }
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final l10n = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await action();
      ref.read(ownerRefreshProvider.notifier).state++;
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerStaffProvider(businessId));

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.ownerStaffTitle),
        actions: [
          IconButton(
            onPressed: _busy ? null : _addStaff,
            icon: const Icon(Icons.person_add_alt_1_rounded),
            tooltip: l10n.ownerAddStaff,
          ),
        ],
      ),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<Paged<StaffMember>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, page) {
                if (page.data.isEmpty) {
                  return OwnerEmptyState(
                    icon: Icons.badge_outlined,
                    title: l10n.ownerStaffEmpty,
                    body: l10n.ownerAddStaff,
                    action: FilledButton.icon(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 46)),
                      onPressed: _addStaff,
                      icon: const Icon(Icons.person_add_alt_1_rounded),
                      label: Text(l10n.ownerAddStaff),
                    ),
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                    itemCount: page.data.length + (_busy ? 1 : 0),
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) {
                      if (index == 0 && _busy) {
                        return const Padding(
                          padding: EdgeInsets.only(bottom: 4),
                          child: LinearProgressIndicator(),
                        );
                      }
                      final item = page.data[index - (_busy ? 1 : 0)];
                      return OwnerCard(
                        child: Column(
                          children: [
                            Row(
                              children: [
                                Container(
                                  width: 42,
                                  height: 42,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: AppPalette.lavender.withValues(
                                      alpha: theme.brightness == Brightness.dark ? 0.16 : 1,
                                    ),
                                    shape: BoxShape.circle,
                                  ),
                                  child: Icon(
                                    Icons.support_agent_rounded,
                                    color: theme.colorScheme.primary,
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        OwnerFormat.phone(item.phone),
                                        style: theme.textTheme.titleSmall?.copyWith(
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                      Text(
                                        '${item.email ?? l10n.ownerEmailOptional} · ${item.language}',
                                        style: theme.textTheme.bodySmall?.copyWith(
                                          color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                OwnerBadge(
                                  item.status,
                                  color: item.isActive ? AppPalette.success : AppPalette.danger,
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  child: OutlinedButton(
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 40),
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _run(() async {
                                              await ref
                                                  .read(ownerApiProvider)
                                                  .setStaffStatus(
                                                    businessId,
                                                    item.id,
                                                    item.isActive ? 'SUSPENDED' : 'ACTIVE',
                                                  );
                                              if (context.mounted) {
                                                ownerSnack(
                                                  context,
                                                  item.isActive
                                                      ? l10n.ownerDeactivate
                                                      : l10n.ownerReactivate,
                                                );
                                              }
                                            }),
                                    child: Text(
                                      item.isActive ? l10n.ownerDeactivate : l10n.ownerReactivate,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: OutlinedButton(
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 40),
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _run(() async {
                                              final password = await ref
                                                  .read(ownerApiProvider)
                                                  .resetStaffPassword(businessId, item.id);
                                              if (context.mounted) {
                                                await _showPassword(
                                                  l10n.ownerTempPasswordTitle,
                                                  password,
                                                );
                                                if (context.mounted) {
                                                  ownerSnack(context, l10n.ownerPasswordReset);
                                                }
                                              }
                                            }),
                                    child: Text(l10n.ownerResetPassword),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                );
              },
            ),
    );
  }
}
