import 'package:flutter/material.dart';

import '../theme/app_design.dart';
import 'brand.dart';

/// The ledger kinds a [TransactionTile] can render, mapped to a consistent
/// icon + semantic colour so history, home and detail all agree.
enum AppTxKind { earn, redeem, expire, adjust, transfer }

extension AppTxKindStyle on AppTxKind {
  IconData get icon => switch (this) {
    AppTxKind.earn => Icons.add_circle_rounded,
    AppTxKind.redeem => Icons.redeem_rounded,
    AppTxKind.expire => Icons.timer_off_rounded,
    AppTxKind.adjust => Icons.tune_rounded,
    AppTxKind.transfer => Icons.swap_horiz_rounded,
  };

  Color color(ColorScheme scheme) => switch (this) {
    AppTxKind.earn => AppPalette.success,
    AppTxKind.redeem => scheme.primary,
    AppTxKind.expire => AppPalette.warning,
    AppTxKind.adjust => AppPalette.info,
    AppTxKind.transfer => AppPalette.accent,
  };
}

/// Screen header: title (+ optional subtitle) with trailing actions.
class AppHeader extends StatelessWidget implements PreferredSizeWidget {
  const AppHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.actions = const [],
    this.leading,
    this.centerTitle = false,
  });

  final String title;
  final String? subtitle;
  final List<Widget> actions;
  final Widget? leading;
  final bool centerTitle;

  @override
  Size get preferredSize => Size.fromHeight(subtitle == null ? 56 : 68);

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return AppBar(
      leading: leading,
      centerTitle: centerTitle,
      title: Column(
        crossAxisAlignment: centerTitle
            ? CrossAxisAlignment.center
            : CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            mainAxisSize: centerTitle ? MainAxisSize.min : MainAxisSize.max,
            children: [
              const BrandMark(size: 26),
              const SizedBox(width: 8),
              Flexible(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis)),
            ],
          ),
          if (subtitle != null)
            Text(
              subtitle!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                fontWeight: FontWeight.w500,
              ),
            ),
        ],
      ),
      actions: actions,
    );
  }
}

/// Section title with an optional trailing action ("See all", filter, …).
class SectionHeader extends StatelessWidget {
  const SectionHeader({
    super.key,
    required this.title,
    this.actionLabel,
    this.onAction,
    this.icon,
    this.padding = const EdgeInsets.only(bottom: AppSpace.md),
  });

  final String title;
  final String? actionLabel;
  final VoidCallback? onAction;
  final IconData? icon;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: padding,
      child: Row(
        children: [
          if (icon != null) ...[
            Icon(icon, size: 18, color: theme.colorScheme.primary),
            const SizedBox(width: AppSpace.sm),
          ],
          Expanded(
            child: Text(
              title,
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          if (actionLabel != null && onAction != null)
            TextButton(onPressed: onAction, child: Text(actionLabel!)),
        ],
      ),
    );
  }
}

/// Primary call-to-action with optional leading icon and busy state.
class PrimaryButton extends StatelessWidget {
  const PrimaryButton({
    super.key,
    required this.label,
    this.onPressed,
    this.icon,
    this.busy = false,
    this.expand = true,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final button = FilledButton(
      onPressed: busy ? null : onPressed,
      child: busy
          ? const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(
                strokeWidth: 2.2,
                color: Colors.white,
              ),
            )
          : (icon == null
                ? Text(label)
                : Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 20),
                      const SizedBox(width: AppSpace.sm),
                      Text(label),
                    ],
                  )),
    );
    return expand ? SizedBox(width: double.infinity, child: button) : button;
  }
}

/// Secondary (outlined) action, mirroring [PrimaryButton].
class SecondaryButton extends StatelessWidget {
  const SecondaryButton({
    super.key,
    required this.label,
    this.onPressed,
    this.icon,
    this.busy = false,
    this.expand = true,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final button = OutlinedButton(
      onPressed: busy ? null : onPressed,
      child: busy
          ? const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2.2),
            )
          : (icon == null
                ? Text(label)
                : Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 20),
                      const SizedBox(width: AppSpace.sm),
                      Text(label),
                    ],
                  )),
    );
    return expand ? SizedBox(width: double.infinity, child: button) : button;
  }
}

/// Themed text field with label, hint, leading icon and inline error.
///
/// Data-entry field (phone, amount, …): typing is raw and computer-like by
/// default — no autocorrect or suggestion strip mutating the value — and
/// [onSubmitted]/[textInputAction] wire the Enter key like a web form.
class AppTextField extends StatelessWidget {
  const AppTextField({
    super.key,
    required this.controller,
    this.label,
    this.hint,
    this.icon,
    this.keyboardType,
    this.errorText,
    this.onChanged,
    this.onSubmitted,
    this.maxLines = 1,
    this.enabled = true,
    this.textInputAction,
    this.autocorrect = false,
    this.enableSuggestions = false,
    this.focusNode,
  });

  final TextEditingController controller;
  final String? label;
  final String? hint;
  final IconData? icon;
  final TextInputType? keyboardType;
  final String? errorText;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final int maxLines;
  final bool enabled;
  final TextInputAction? textInputAction;
  final bool autocorrect;
  final bool enableSuggestions;
  final FocusNode? focusNode;

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: controller,
      focusNode: focusNode,
      keyboardType: keyboardType,
      maxLines: maxLines,
      enabled: enabled,
      onChanged: onChanged,
      onSubmitted: onSubmitted,
      textInputAction: textInputAction,
      autocorrect: autocorrect,
      enableSuggestions: enableSuggestions,
      decoration: InputDecoration(
        labelText: label,
        hintText: hint,
        errorText: errorText,
        prefixIcon: icon == null ? null : Icon(icon, size: 20),
      ),
    );
  }
}

/// A coin amount with icon + unit label, in a compact or hero size.
class CoinBalance extends StatelessWidget {
  const CoinBalance({
    super.key,
    required this.coins,
    required this.unitLabel,
    this.hero = false,
    this.color,
  });

  final int coins;
  final String unitLabel;
  final bool hero;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tint = color ?? theme.colorScheme.primary;
    final unitTint = color != null
        ? color!.withValues(alpha: 0.8)
        : theme.colorScheme.onSurface.withValues(alpha: 0.55);
    return Row(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Icon(Icons.monetization_on_rounded, size: hero ? 30 : 18, color: tint),
        const SizedBox(width: AppSpace.sm),
        Text(
          '$coins',
          style: (hero
                  ? theme.textTheme.displaySmall
                  : theme.textTheme.titleLarge)
              ?.copyWith(
                color: tint,
                fontWeight: FontWeight.w800,
                height: 1,
              ),
        ),
        const SizedBox(width: AppSpace.xs),
        Padding(
          padding: const EdgeInsets.only(bottom: 3),
          child: Text(
            unitLabel,
            style: theme.textTheme.labelMedium?.copyWith(color: unitTint),
          ),
        ),
      ],
    );
  }
}

/// Redeem-activation progress: a rounded bar plus a locked/active caption.
class ActivationProgress extends StatelessWidget {
  const ActivationProgress({
    super.key,
    required this.balance,
    required this.threshold,
    required this.locked,
    required this.progressLabel,
    this.onDark = false,
  });

  final int balance;
  final int threshold;
  final bool locked;
  final String progressLabel;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final track = onDark
        ? Colors.white.withValues(alpha: 0.18)
        : theme.colorScheme.primary.withValues(alpha: 0.12);
    final fill = locked ? AppPalette.accent : AppPalette.success;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(AppRadius.pill),
          child: LinearProgressIndicator(
            value: threshold <= 0 ? 1 : (balance / threshold).clamp(0.0, 1.0),
            minHeight: 8,
            backgroundColor: track,
            valueColor: AlwaysStoppedAnimation(fill),
          ),
        ),
        const SizedBox(height: AppSpace.sm),
        Text(
          progressLabel,
          style: theme.textTheme.labelSmall?.copyWith(
            color: onDark
                ? Colors.white.withValues(alpha: 0.85)
                : theme.colorScheme.onSurface.withValues(alpha: 0.65),
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    );
  }
}

/// A rounded surface card with optional tap and a soft elevation.
class UiCard extends StatelessWidget {
  const UiCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(AppSpace.lg),
    this.onTap,
    this.gradient,
    this.border,
  });

  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Gradient? gradient;
  final Color? border;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final card = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: gradient == null ? theme.colorScheme.surface : null,
        gradient: gradient,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(
          color: border ?? theme.colorScheme.outline.withValues(alpha: 0.5),
        ),
        boxShadow: [
          BoxShadow(
            color: theme.colorScheme.shadow.withValues(
              alpha: theme.brightness == Brightness.dark ? 0.4 : 0.06,
            ),
            blurRadius: 18,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: Material(type: MaterialType.transparency, child: child),
    );
    if (onTap == null) return card;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: onTap,
        child: card,
      ),
    );
  }
}

/// Circular monogram (business or person initial / network avatar).
class MonogramAvatar extends StatelessWidget {
  const MonogramAvatar({
    super.key,
    required this.letter,
    this.imageUrl,
    this.size = 48,
    this.onDark = false,
  });

  final String letter;
  final String? imageUrl;
  final double size;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (imageUrl != null && imageUrl!.isNotEmpty) {
      return CircleAvatar(
        radius: size / 2,
        backgroundColor: theme.colorScheme.primaryContainer,
        backgroundImage: NetworkImage(imageUrl!),
      );
    }
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: onDark
              ? const [Color(0xFF0B6B4A), AppPalette.success]
              : [theme.colorScheme.primary, theme.colorScheme.secondary],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(size * 0.32),
        border: onDark
            ? Border.all(color: Colors.white.withValues(alpha: 0.22))
            : null,
      ),
      child: Text(
        letter.isEmpty ? '?' : letter.substring(0, 1).toUpperCase(),
        style: TextStyle(
          color: Colors.white,
          fontSize: size * 0.42,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

/// One business wallet row: monogram, name, joined date, balance, status,
/// and an activation bar when locked. Used by Home and the Wallet tab.
class WalletCard extends StatelessWidget {
  const WalletCard({
    super.key,
    required this.businessName,
    required this.balance,
    required this.joinedLabel,
    required this.coinsLabel,
    required this.onTap,
    this.customerCode,
    this.activated = true,
    this.threshold,
    this.unlockProgressLabel,
    this.activeLabel,
  });

  final String businessName;
  final int balance;
  final String joinedLabel;
  final String coinsLabel;
  final VoidCallback onTap;
  final String? customerCode;
  final bool activated;
  final int? threshold;
  final String? unlockProgressLabel;
  final String? activeLabel;

  bool get _isLocked => !activated && threshold != null;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return UiCard(
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              MonogramAvatar(letter: businessName, size: 46),
              const SizedBox(width: AppSpace.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            businessName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: theme.textTheme.titleMedium,
                          ),
                        ),
                        if (!_isLocked &&
                            threshold != null &&
                            activeLabel != null) ...[
                          const SizedBox(width: AppSpace.sm),
                          _StatusPill(
                            label: activeLabel!,
                            color: AppPalette.success,
                          ),
                        ],
                        if (_isLocked) ...[
                          const SizedBox(width: AppSpace.sm),
                          _StatusPill(
                            label: '🔒',
                            color: AppPalette.warning,
                            iconOnly: true,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      customerCode != null ? '$customerCode · $joinedLabel' : joinedLabel,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(
                          alpha: 0.5,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: AppSpace.sm),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    '$balance',
                    style: theme.textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    coinsLabel,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                    ),
                  ),
                ],
              ),
              const SizedBox(width: AppSpace.xs),
              Icon(
                Icons.chevron_right_rounded,
                color: theme.colorScheme.onSurface.withValues(alpha: 0.3),
              ),
            ],
          ),
          if (_isLocked && unlockProgressLabel != null) ...[
            const SizedBox(height: AppSpace.md),
            ActivationProgress(
              balance: balance,
              threshold: threshold!,
              locked: true,
              progressLabel: unlockProgressLabel!,
            ),
          ],
        ],
      ),
    );
  }
}

/// Small rounded status chip (Active / Locked / etc.).
class _StatusPill extends StatelessWidget {
  const _StatusPill({
    required this.label,
    required this.color,
    this.iconOnly = false,
  });

  final String label;
  final Color color;
  final bool iconOnly;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.symmetric(horizontal: iconOnly ? 6 : 9, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: iconOnly
          ? Icon(Icons.lock_outline_rounded, size: 13, color: color)
          : Text(
              label,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
    );
  }
}

/// Discover list row: business monogram, name, meta line and a joined badge.
class BusinessCard extends StatelessWidget {
  const BusinessCard({
    super.key,
    required this.name,
    required this.metaLabel,
    this.detailsLabel,
    this.logoUrl,
    this.onTap,
    this.joinedBadge,
  });

  final String name;
  final String metaLabel;
  final String? detailsLabel;
  final String? logoUrl;
  final VoidCallback? onTap;
  final String? joinedBadge;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return UiCard(
      onTap: onTap,
      padding: const EdgeInsets.all(AppSpace.md + 2),
      child: Row(
        children: [
          MonogramAvatar(letter: name, imageUrl: logoUrl, size: 50),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall,
                ),
                const SizedBox(height: 2),
                Text(
                  metaLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                  ),
                ),
                if (detailsLabel != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    detailsLabel!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: theme.colorScheme.primary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (joinedBadge != null) ...[
            const SizedBox(width: AppSpace.sm),
            _StatusPill(label: joinedBadge!, color: AppPalette.success),
          ],
          Icon(
            Icons.chevron_right_rounded,
            color: theme.colorScheme.onSurface.withValues(alpha: 0.3),
          ),
        ],
      ),
    );
  }
}

/// A ledger row: kind icon, title, sub-line and signed, colour-coded coins.
class TransactionTile extends StatelessWidget {
  const TransactionTile({
    super.key,
    required this.kind,
    required this.title,
    required this.subtitle,
    required this.coins,
    required this.coinsLabel,
    this.onTap,
  });

  final AppTxKind kind;
  final String title;
  final String subtitle;
  final int coins;
  final String coinsLabel;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = kind.color(theme.colorScheme);
    final positive = coins >= 0;
    return UiCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpace.md,
        vertical: AppSpace.md,
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: tone.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(AppRadius.sm + 2),
            ),
            child: Icon(kind.icon, size: 20, color: tone),
          ),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall,
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpace.sm),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${positive ? '+' : ''}$coins',
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                  color: positive
                      ? AppPalette.success
                      : theme.colorScheme.error,
                ),
              ),
              Text(
                coinsLabel,
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.45),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Notification row with an unread dot and relative-time sub-line.
class NotificationCard extends StatelessWidget {
  const NotificationCard({
    super.key,
    required this.title,
    required this.body,
    required this.timeLabel,
    this.unread = false,
    this.onTap,
  });

  final String title;
  final String body;
  final String timeLabel;
  final bool unread;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return UiCard(
      onTap: onTap,
      padding: const EdgeInsets.all(AppSpace.md + 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: theme.colorScheme.primary.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(AppRadius.sm + 2),
            ),
            child: Icon(
              Icons.notifications_rounded,
              size: 20,
              color: theme.colorScheme.primary,
            ),
          ),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.titleSmall,
                      ),
                    ),
                    if (unread)
                      Container(
                        width: 9,
                        height: 9,
                        margin: const EdgeInsets.only(left: 6),
                        decoration: const BoxDecoration(
                          color: AppPalette.primary,
                          shape: BoxShape.circle,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  body,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  timeLabel,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.4),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Polished empty state.
class AppEmptyState extends StatelessWidget {
  const AppEmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.body,
    this.action,
  });

  final IconData icon;
  final String title;
  final String body;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.xxl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 84,
              height: 84,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: theme.colorScheme.primary.withValues(alpha: 0.10),
              ),
              child: Icon(icon, size: 38, color: theme.colorScheme.primary),
            ),
            const SizedBox(height: AppSpace.lg),
            Text(
              title,
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium,
            ),
            const SizedBox(height: AppSpace.sm),
            Text(
              body,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
              ),
            ),
            if (action != null) ...[
              const SizedBox(height: AppSpace.lg),
              action!,
            ],
          ],
        ),
      ),
    );
  }
}

/// Polished error state with retry.
class AppErrorState extends StatelessWidget {
  const AppErrorState({
    super.key,
    required this.message,
    this.onRetry,
    this.retryLabel,
  });

  final String message;
  final VoidCallback? onRetry;
  final String? retryLabel;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.xxl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 84,
              height: 84,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: theme.colorScheme.error.withValues(alpha: 0.10),
              ),
              child: Icon(
                Icons.cloud_off_rounded,
                size: 38,
                color: theme.colorScheme.error,
              ),
            ),
            const SizedBox(height: AppSpace.lg),
            Text(
              message,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
              ),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: AppSpace.lg),
              SecondaryButton(
                label: retryLabel ?? 'Retry',
                onPressed: onRetry,
                expand: false,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// A pulsing placeholder block used for skeleton loading.
class SkeletonBox extends StatefulWidget {
  const SkeletonBox({
    super.key,
    this.height = 16,
    this.width = double.infinity,
    this.radius = AppRadius.sm,
  });

  final double height;
  final double width;
  final double radius;

  @override
  State<SkeletonBox> createState() => _SkeletonBoxState();
}

class _SkeletonBoxState extends State<SkeletonBox>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final base = theme.colorScheme.onSurface.withValues(alpha: 0.08);
    final highlight = theme.colorScheme.onSurface.withValues(alpha: 0.16);
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        final t = _controller.value;
        return Container(
          height: widget.height,
          width: widget.width,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(widget.radius),
            gradient: LinearGradient(
              colors: [
                Color.lerp(base, highlight, t) ?? base,
                Color.lerp(highlight, base, t) ?? highlight,
              ],
            ),
          ),
        );
      },
    );
  }
}

/// Premium emerald-tinted backdrop for the onboarding/auth screens. Adapts to
/// light and dark brightness with soft brand glows.
class AuthBackground extends StatelessWidget {
  const AuthBackground({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: isDark
              ? const [Color(0xFF063D2C), Color(0xFF0B5F43)]
              : const [Color(0xFFF5F5F0), Color(0xFFE4F8F0)],
        ),
      ),
      child: Stack(
        children: [
          Positioned(
            top: -160,
            right: -120,
            child: _AuthGlow(
              size: 340,
              color: AppPalette.primary.withValues(alpha: isDark ? 0.22 : 0.16),
            ),
          ),
          Positioned(
            bottom: -200,
            left: -140,
            child: _AuthGlow(
              size: 320,
              color: AppPalette.accent.withValues(alpha: isDark ? 0.12 : 0.14),
            ),
          ),
          child,
        ],
      ),
    );
  }
}

class _AuthGlow extends StatelessWidget {
  const _AuthGlow({required this.size, required this.color});

  final double size;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(colors: [color, color.withValues(alpha: 0)]),
        ),
      ),
    );
  }
}

/// A list of skeleton rows for loading states.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.count = 4, this.height = 72});

  final int count;
  final double height;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (var i = 0; i < count; i++) ...[
          SkeletonBox(height: height, radius: AppRadius.lg),
          if (i != count - 1) const SizedBox(height: AppSpace.md),
        ],
      ],
    );
  }
}
