import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerCustomerDetailScreen extends ConsumerStatefulWidget {
  const OwnerCustomerDetailScreen({
    super.key,
    required this.customerId,
    this.initial,
  });

  final String customerId;
  final OwnerCustomer? initial;

  @override
  ConsumerState<OwnerCustomerDetailScreen> createState() => _OwnerCustomerDetailScreenState();
}

class _OwnerCustomerDetailScreenState extends ConsumerState<OwnerCustomerDetailScreen> {
  OwnerCustomer? _customer;
  List<TransactionItem> _transactions = const [];
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _customer = widget.initial;
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) {
      setState(() => _loading = false);
      return;
    }
    setState(() {
      _loading = _customer == null;
      _error = null;
    });
    try {
      final api = ref.read(ownerApiProvider);
      var customer = _customer;
      if (customer == null) {
        final page = await api.customers(businessId, limit: 100);
        for (final item in page.data) {
          if (item.id == widget.customerId) {
            customer = item;
            break;
          }
        }
      }
      final tx = await api.transactions(businessId, limit: 100, customerId: widget.customerId);
      if (!mounted) return;
      setState(() {
        _customer = customer;
        _transactions = tx.data;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _activateWallet() async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final customer = _customer;
    if (businessId == null || customer == null) return;
    final reason = await ownerPromptText(
      context,
      title: l10n.ownerActivateWallet,
      label: l10n.ownerActivateWalletReason,
      maxLines: 2,
    );
    if (reason == null || reason.length < 3 || !mounted) return;
    await _mutate(() async {
      final updated = await ref
          .read(ownerApiProvider)
          .activateWallet(businessId, customer.id, reason);
      if (mounted) {
        setState(() => _customer = updated);
        ownerSnack(context, l10n.ownerWalletActivated);
        ref.read(ownerRefreshProvider.notifier).state++;
      }
    });
  }

  Future<void> _toggleSms(OwnerCustomer customer) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final next = !customer.smsOptOut;
    await _mutate(() async {
      await ref.read(ownerApiProvider).setSmsOptOut(businessId, customer.id, next);
      if (mounted) {
        setState(() => _customer = customer.copyWith(smsOptOut: next));
        ownerSnack(context, next ? l10n.ownerSmsOptOut : l10n.ownerSmsReenable);
      }
    });
  }

  Future<void> _mutate(Future<void> Function() action) async {
    final l10n = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await action();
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
    final customer = _customer;

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.ownerCustomerDetails),
        actions: [
          IconButton(
            onPressed: _loading ? null : _load,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _loading
          ? const OwnerSkeletonList()
          : _error != null && customer == null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!),
                        const SizedBox(height: 12),
                        FilledButton(
                          style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
                          onPressed: _load,
                          child: Text(l10n.commonRetry),
                        ),
                      ],
                    ),
                  ),
                )
              : customer == null
                  ? OwnerEmptyState(icon: Icons.person_off_outlined, title: l10n.ownerNoCustomersFound)
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
                        children: [
                          OwnerCard(
                            child: Row(
                              children: [
                                Container(
                                  width: 54,
                                  height: 54,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    gradient: AppGradients.ctaLinear,
                                    shape: BoxShape.circle,
                                  ),
                                  child: Text(
                                    customer.displayName.isEmpty
                                        ? '?'
                                        : customer.displayName[0].toUpperCase(),
                                    style: theme.textTheme.titleLarge?.copyWith(
                                      color: Colors.white,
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
                                        customer.displayName,
                                        style: theme.textTheme.titleMedium?.copyWith(
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                      const SizedBox(height: 3),
                                      Text(
                                        OwnerFormat.phone(customer.phone),
                                        style: theme.textTheme.bodySmall,
                                      ),
                                      if (customer.customerCode != null)
                                        Text(
                                          customer.customerCode!,
                                          style: theme.textTheme.labelMedium?.copyWith(
                                            color: theme.colorScheme.primary,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                OwnerBadge(
                                  customer.claimed ? l10n.ownerAppInstalled : l10n.ownerAppNotInstalled,
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 12),
                          OwnerCard(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            l10n.ownerBalanceCoins,
                                            style: theme.textTheme.labelMedium?.copyWith(
                                              color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                            ),
                                          ),
                                          Text(
                                            OwnerFormat.coins(customer.balance),
                                            style: theme.textTheme.headlineSmall?.copyWith(
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    OwnerBadge(
                                      customer.wallet.activated
                                          ? l10n.ownerWalletActive
                                          : l10n.ownerWalletLocked,
                                      color: customer.wallet.activated
                                          ? AppPalette.success
                                          : AppPalette.warning,
                                    ),
                                  ],
                                ),
                                if (!customer.wallet.activated &&
                                    customer.wallet.threshold != null) ...[
                                  const SizedBox(height: 10),
                                  LinearProgressIndicator(
                                    value: customer.wallet.threshold == 0
                                        ? 0
                                        : (customer.balance / customer.wallet.threshold!)
                                            .clamp(0, 1),
                                    minHeight: 7,
                                    borderRadius: BorderRadius.circular(99),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    '${customer.balance} / ${customer.wallet.threshold} · '
                                    '${l10n.ownerBalanceCoins}: ${OwnerFormat.coins(customer.wallet.coinsToActivate ?? 0)}',
                                    style: theme.textTheme.labelSmall,
                                  ),
                                ],
                                const SizedBox(height: 12),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: [
                                    OwnerBadge('${l10n.ownerJoinedDate}: ${OwnerFormat.date(customer.joinedAt)}'),
                                    OwnerBadge(
                                      '${l10n.ownerLanguageField}: ${customer.language}',
                                      color: AppPalette.info,
                                    ),
                                    OwnerBadge(
                                      customer.smsOptOut ? l10n.ownerSmsOptOut : l10n.ownerSmsReenable,
                                      color: customer.smsOptOut ? AppPalette.danger : AppPalette.success,
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 12),
                          _CustomerTotals(transactions: _transactions, customer: customer),
                          const SizedBox(height: 14),
                          if (_busy) const Padding(
                            padding: EdgeInsets.only(bottom: 10),
                            child: LinearProgressIndicator(),
                          ),
                          if (!customer.wallet.activated)
                            FilledButton.icon(
                              onPressed: _busy ? null : _activateWallet,
                              icon: const Icon(Icons.lock_open_rounded),
                              label: Text(l10n.ownerActivateWallet),
                            ),
                          if (!customer.wallet.activated) const SizedBox(height: 10),
                          OutlinedButton.icon(
                            onPressed: _busy ? null : () => _toggleSms(customer),
                            icon: Icon(
                              customer.smsOptOut
                                  ? Icons.sms_failed_outlined
                                  : Icons.sms_outlined,
                            ),
                            label: Text(
                              customer.smsOptOut ? l10n.ownerSmsReenable : l10n.ownerSmsOptOut,
                            ),
                          ),
                          const SizedBox(height: 20),
                          OwnerSectionTitle(l10n.ownerTransactionHistory),
                          if (_transactions.isEmpty)
                            OwnerCard(
                              child: Text(
                                l10n.ownerNoTransactions,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                ),
                              ),
                            )
                          else
                            ..._transactions.map(
                              (tx) => Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: OwnerCard(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                  child: Row(
                                    children: [
                                      Icon(
                                        tx.coins >= 0
                                            ? Icons.add_circle_outline_rounded
                                            : Icons.remove_circle_outline_rounded,
                                        color: tx.coins >= 0 ? AppPalette.success : AppPalette.info,
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment: CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              tx.type,
                                              style: theme.textTheme.bodyMedium?.copyWith(
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                            Text(
                                              OwnerFormat.dateTime(tx.createdAt),
                                              style: theme.textTheme.labelSmall?.copyWith(
                                                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      Text(
                                        '${tx.coins > 0 ? '+' : ''}${tx.coins}',
                                        style: theme.textTheme.titleSmall?.copyWith(
                                          fontWeight: FontWeight.w800,
                                          color: tx.coins >= 0 ? AppPalette.success : AppPalette.info,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
    );
  }
}

class _CustomerTotals extends StatelessWidget {
  const _CustomerTotals({required this.transactions, required this.customer});

  final List<TransactionItem> transactions;
  final OwnerCustomer customer;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final earned = transactions.where((tx) => tx.type == 'EARN').fold<int>(0, (sum, tx) => sum + tx.coins);
    final redeemed = transactions
        .where((tx) => tx.type == 'REDEEM')
        .fold<int>(0, (sum, tx) => sum + tx.coins.abs());
    final visits = transactions.where((tx) => tx.type == 'EARN').length;
    return OwnerStatGrid(
      items: [
        StatTileData(label: l10n.ownerEarnedCoins, value: OwnerFormat.intNumber(earned), icon: Icons.add_rounded),
        StatTileData(
          label: l10n.ownerRedeemedCoins,
          value: OwnerFormat.intNumber(redeemed),
          icon: Icons.redeem_rounded,
          color: AppPalette.info,
        ),
        StatTileData(
          label: l10n.ownerTransactionHistory,
          value: '${transactions.length}',
          icon: Icons.receipt_long_rounded,
        ),
        StatTileData(
          label: l10n.ownerJoinedDate,
          value: '${visits}x',
          icon: Icons.event_repeat_rounded,
          color: AppPalette.success,
        ),
      ],
    );
  }
}
