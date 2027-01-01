import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/theme/app_design.dart';
import '../../../../core/widgets/async_view.dart';
import '../../../../core/widgets/brand.dart';
import '../../../../l10n/generated/app_localizations.dart';
import '../../../auth/domain/app_user.dart';
import '../../application/owner_business_controller.dart';

/// Formatting helpers for the owner app. Business time is shown in
/// Africa/Addis_Ababa (UTC+3, no DST); storage/transport stays UTC.
abstract final class OwnerFormat {
  static const _addisOffset = Duration(hours: 3);

  static DateTime addis(DateTime utc) => utc.toUtc().add(_addisOffset);

  static String dateTime(DateTime? value) {
    if (value == null) return '—';
    final d = addis(value);
    return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')} '
        '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
  }

  static String date(DateTime? value) {
    if (value == null) return '—';
    final d = addis(value);
    return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }

  static String shortDate(DateTime? value) {
    if (value == null) return '—';
    final d = addis(value);
    return '${d.month}/${d.day}';
  }

  static String intNumber(int value) => value.toString().replaceAllMapped(
        RegExp(r'\B(?=(\d{3})+(?!\d))'),
        (_) => ',',
      );

  static String etb(String? value) {
    if (value == null || value.isEmpty) return 'ETB 0.00';
    final points = value.split('.');
    final whole = int.tryParse(points.first) ?? 0;
    final fraction = points.length > 1 ? points[1].padRight(2, '0').substring(0, 2) : '00';
    return 'ETB ${intNumber(whole)}.$fraction';
  }

  static String coins(int value) => '${intNumber(value)} coins';

  static String phone(String? value) {
    if (value == null || value.isEmpty) return '—';
    final digits = value.replaceAll(RegExp(r'[^\d]'), '');
    if (digits.length == 12 && digits.startsWith('251')) {
      final local = '0${digits.substring(3)}';
      return '${local.substring(0, 4)} ${local.substring(4, 7)} ${local.substring(7)}';
    }
    return value;
  }
}

class OwnerCard extends StatelessWidget {
  const OwnerCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.onTap,
    this.color,
    this.borderColor,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final Color? color;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final content = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: color ?? theme.colorScheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(
          color: borderColor ?? theme.colorScheme.outline.withValues(alpha: 0.5),
        ),
      ),
      child: child,
    );
    if (onTap == null) return content;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: onTap,
        child: content,
      ),
    );
  }
}

class OwnerSectionTitle extends StatelessWidget {
  const OwnerSectionTitle(this.title, {super.key, this.actionLabel, this.onAction});

  final String title;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10, top: 6),
      child: Row(
        children: [
          Expanded(
            child: Text(
              title,
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
            ),
          ),
          if (actionLabel != null && onAction != null)
            TextButton(onPressed: onAction, child: Text(actionLabel!)),
        ],
      ),
    );
  }
}

class OwnerBadge extends StatelessWidget {
  const OwnerBadge(this.label, {super.key, this.color});

  final String label;
  final Color? color;

  static Color colorFor(String status) => switch (status.toUpperCase()) {
        'ACTIVE' || 'VERIFIED' || 'REWARDED' || 'AWARDED' || 'MATCHED' || 'PARSED' =>
          AppPalette.success,
        'PENDING' ||
        'PENDING_CUSTOMER_MATCH' ||
        'PENDING_CONFIRMATION' ||
        'UNVERIFIED' ||
        'NO_REWARD' ||
        'MANUAL_REVIEW' ||
        'DRAFT' ||
        'GENERATED' =>
          AppPalette.warning,
        'FAILED' ||
        'REWARD_FAILED' ||
        'MISMATCHED' ||
        'OCR_FAILED' ||
        'REJECTED' ||
        'SUSPENDED' ||
        'DISABLED' ||
        'CANCELLED' =>
          AppPalette.danger,
        'IGNORED' ||
        'DUPLICATE' ||
        'EXPIRED' ||
        'ENDED' ||
        'NOT_PROCESSED' ||
        'NOT_PROVIDED' ||
        'PROCESSING' =>
          AppPalette.info,
        _ => AppPalette.primary,
      };

  @override
  Widget build(BuildContext context) {
    final c = color ?? colorFor(label);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Text(
        label.replaceAll('_', ' '),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: c,
              fontWeight: FontWeight.w800,
            ),
      ),
    );
  }
}

class OwnerEmptyState extends StatelessWidget {
  const OwnerEmptyState({
    super.key,
    required this.icon,
    required this.title,
    this.body,
    this.action,
  });

  final IconData icon;
  final String title;
  final String? body;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 68,
              height: 68,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: AppPalette.lavender.withValues(
                  alpha: theme.brightness == Brightness.dark ? 0.15 : 1,
                ),
              ),
              child: Icon(icon, color: theme.colorScheme.primary, size: 30),
            ),
            const SizedBox(height: 14),
            Text(title, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            if (body != null) ...[
              const SizedBox(height: 6),
              Text(
                body!,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                ),
              ),
            ],
            if (action != null) ...[const SizedBox(height: 16), action!],
          ],
        ),
      ),
    );
  }
}

class OwnerSkeletonList extends StatelessWidget {
  const OwnerSkeletonList({super.key, this.count = 4});

  final int count;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListView.separated(
      padding: const EdgeInsets.all(20),
      itemCount: count,
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (_, _) => Container(
        height: 88,
        decoration: BoxDecoration(
          color: theme.colorScheme.surface,
          borderRadius: BorderRadius.circular(AppRadius.lg),
          border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.4)),
        ),
        child: Center(
          child: SizedBox(
            width: 22,
            height: 22,
            child: CircularProgressIndicator(
              strokeWidth: 2.2,
              color: theme.colorScheme.primary.withValues(alpha: 0.5),
            ),
          ),
        ),
      ),
    );
  }
}

/// Renders an AsyncValue using WAFA's shared error/retry surface.
class OwnerAsync<T> extends StatelessWidget {
  const OwnerAsync({
    super.key,
    required this.value,
    required this.builder,
    this.onRetry,
  });

  final AsyncValue<T> value;
  final Widget Function(BuildContext context, T data) builder;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return AsyncView<T>(
      value: value,
      onRetry: onRetry,
      loading: const OwnerSkeletonList(),
      builder: builder,
    );
  }
}

class StatTileData {
  const StatTileData({required this.label, required this.value, this.icon, this.color});

  final String label;
  final String value;
  final IconData? icon;
  final Color? color;
}

class OwnerStatGrid extends StatelessWidget {
  const OwnerStatGrid({super.key, required this.items});

  final List<StatTileData> items;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return LayoutBuilder(
      builder: (context, constraints) {
        const gap = 10.0;
        final width = (constraints.maxWidth - gap) / 2;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: items
              .map(
                (item) => SizedBox(
                  width: width,
                  child: OwnerCard(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              item.icon ?? Icons.insights_rounded,
                              size: 17,
                              color: item.color ?? theme.colorScheme.primary,
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                item.label,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            item.value,
                            style: theme.textTheme.titleLarge?.copyWith(
                              fontWeight: FontWeight.w800,
                              letterSpacing: -0.4,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              )
              .toList(),
        );
      },
    );
  }
}

class OwnerBarPoint {
  const OwnerBarPoint(this.label, this.primary, [this.secondary = 0]);

  final String label;
  final int primary;
  final int secondary;
}

/// Clean two-series bar chart (issued vs redeemed / activity).
class OwnerBarChart extends StatelessWidget {
  const OwnerBarChart({
    super.key,
    required this.points,
    required this.primaryLabel,
    required this.secondaryLabel,
    this.height = 160,
  });

  final List<OwnerBarPoint> points;
  final String primaryLabel;
  final String secondaryLabel;
  final double height;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (points.isEmpty) {
      return SizedBox(
        height: height,
        child: Center(
          child: Text(
            '—',
            style: theme.textTheme.titleLarge?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.3),
            ),
          ),
        ),
      );
    }
    final maxValue = points.fold<int>(
      1,
      (max, p) => [max, p.primary, p.secondary].reduce((a, b) => a > b ? a : b),
    );
    final visible = points.length > 8 ? points.sublist(points.length - 8) : points;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            _LegendDot(color: theme.colorScheme.primary, label: primaryLabel),
            const SizedBox(width: 14),
            _LegendDot(color: AppPalette.accent, label: secondaryLabel),
          ],
        ),
        const SizedBox(height: 14),
        SizedBox(
          height: height,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: visible
                .map(
                  (point) => Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 3),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          Expanded(
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Expanded(
                                  child: Tooltip(
                                    message: '${point.primary}',
                                    child: Container(
                                      height: (height - 26) *
                                          (point.primary / maxValue).clamp(0.02, 1.0),
                                      decoration: BoxDecoration(
                                        color: theme.colorScheme.primary,
                                        borderRadius: const BorderRadius.vertical(
                                          top: Radius.circular(5),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 2),
                                Expanded(
                                  child: Tooltip(
                                    message: '${point.secondary}',
                                    child: Container(
                                      height: (height - 26) *
                                          (point.secondary / maxValue).clamp(0.02, 1.0),
                                      decoration: BoxDecoration(
                                        color: AppPalette.accent,
                                        borderRadius: const BorderRadius.vertical(
                                          top: Radius.circular(5),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            point.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: theme.textTheme.labelSmall?.copyWith(
                              fontSize: 10,
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                )
                .toList(),
          ),
        ),
      ],
    );
  }
}

class _LegendDot extends StatelessWidget {
  const _LegendDot({required this.color, required this.label});

  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 9,
          height: 9,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 6),
        Text(label, style: Theme.of(context).textTheme.labelSmall),
      ],
    );
  }
}

/// Top bar used by owner main tabs: business identity + switcher + actions.
class OwnerTopBar extends ConsumerWidget {
  const OwnerTopBar({
    super.key,
    this.title,
    this.showBusiness = true,
    this.actions = const [],
  });

  final String? title;
  final bool showBusiness;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = AppLocalizations.of(context);
    final businesses = ref.watch(ownerBusinessesProvider);
    final active = ref.watch(activeOwnerBusinessProvider);

    return SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 10, 12, 8),
        child: Row(
          children: [
            const BrandMark(size: 34),
            const SizedBox(width: 8),
            if (showBusiness && active != null)
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  onTap: businesses.length > 1
                      ? () => _showBusinessSwitcher(context, ref, businesses, active.id, l10n)
                      : null,
                  child: Row(
                    children: [
                      _BusinessAvatar(name: active.name),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              active.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            Row(
                              children: [
                                OwnerBadge(
                                  active.status,
                                  color: OwnerBadge.colorFor(active.status),
                                ),
                                if (businesses.length > 1) ...[
                                  const SizedBox(width: 6),
                                  Icon(
                                    Icons.expand_more_rounded,
                                    size: 16,
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                  ),
                                ],
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              Expanded(
                child: Text(
                  title ?? '',
                  style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
            ...actions,
            if (showBusiness)
              IconButton(
                tooltip: l10n.profileSettings,
                onPressed: () => context.push('/owner/settings'),
                icon: const Icon(Icons.settings_outlined),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _showBusinessSwitcher(
    BuildContext context,
    WidgetRef ref,
    List<OwnedBusinessRef> businesses,
    String activeId,
    AppLocalizations l10n,
  ) async {
    await showModalBottomSheet<void>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.ownerBusinessSwitchTitle,
                style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
              ),
              const SizedBox(height: 8),
              ...businesses.map(
                (business) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: _BusinessAvatar(name: business.name),
                  title: Text(business.name),
                  subtitle: Text(business.status.toLowerCase()),
                  trailing: business.id == activeId
                      ? const Icon(Icons.check_circle_rounded)
                      : null,
                  onTap: () async {
                    await ref
                        .read(ownerSelectedBusinessIdProvider.notifier)
                        .select(business.id);
                    if (sheetContext.mounted) Navigator.of(sheetContext).pop();
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BusinessAvatar extends StatelessWidget {
  const _BusinessAvatar({required this.name});

  final String name;
  double get size => 40;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final initials = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .take(2)
        .map((w) => w[0].toUpperCase())
        .join();
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        gradient: AppGradients.ctaLinear,
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Text(
        initials.isEmpty ? 'W' : initials,
        style: theme.textTheme.titleSmall?.copyWith(
          color: Colors.white,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

class OwnerActionTile extends StatelessWidget {
  const OwnerActionTile({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.trailing,
    this.onTap,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return OwnerCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      onTap: onTap,
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: AppPalette.lavender.withValues(
                alpha: theme.brightness == Brightness.dark ? 0.16 : 1,
              ),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 20, color: theme.colorScheme.primary),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700)),
                if (subtitle != null)
                  Text(
                    subtitle!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    ),
                  ),
              ],
            ),
          ),
          ?trailing,
          if (onTap != null)
            Icon(
              Icons.chevron_right_rounded,
              color: theme.colorScheme.onSurface.withValues(alpha: 0.4),
            ),
        ],
      ),
    );
  }
}

void ownerSnack(BuildContext context, String message, {bool error = false}) {
  final messenger = ScaffoldMessenger.maybeOf(context);
  messenger?.showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: error ? AppPalette.danger : null,
    ),
  );
}

Future<bool> ownerConfirm(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  required String cancelLabel,
}) async {
  final result = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: Text(cancelLabel),
        ),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  return result ?? false;
}

Future<String?> ownerPromptText(
  BuildContext context, {
  required String title,
  required String label,
  String? initialValue,
  int maxLines = 1,
  bool required = true,
}) async {
  final controller = TextEditingController(text: initialValue);
  final result = await showDialog<String>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: controller,
        maxLines: maxLines,
        autofocus: true,
        decoration: InputDecoration(labelText: label),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(),
          child: Text(MaterialLocalizations.of(dialogContext).cancelButtonLabel),
        ),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
          onPressed: () {
            final value = controller.text.trim();
            if (required && value.isEmpty) return;
            Navigator.of(dialogContext).pop(value);
          },
          child: Text(MaterialLocalizations.of(dialogContext).okButtonLabel),
        ),
      ],
    ),
  );
  controller.dispose();
  return result;
}

Future<void> copyToClipboard(BuildContext context, String text, String message) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (context.mounted) ownerSnack(context, message);
}
