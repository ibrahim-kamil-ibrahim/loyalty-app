import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/payment_models.dart';
import 'payment_scan_labels.dart';
import 'widgets/owner_widgets.dart';

class OwnerPaymentInboxScreen extends ConsumerStatefulWidget {
  const OwnerPaymentInboxScreen({super.key});

  @override
  ConsumerState<OwnerPaymentInboxScreen> createState() => _OwnerPaymentInboxScreenState();
}

class _OwnerPaymentInboxScreenState extends ConsumerState<OwnerPaymentInboxScreen> {
  final _search = TextEditingController();
  Timer? _debounce;

  String? _tab;
  String? _providerId;
  List<PaymentItem> _items = const [];
  String? _nextCursor;
  bool _loading = true;
  bool _loadingMore = false;
  Object? _error;
  int _requestId = 0;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool reset = true}) async {
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) {
      setState(() {
        _items = const [];
        _loading = false;
      });
      return;
    }
    final requestId = ++_requestId;
    if (reset) {
      setState(() {
        _loading = true;
        _error = null;
      });
    } else {
      setState(() => _loadingMore = true);
    }
    try {
      final page = await ref.read(ownerApiProvider).payments(
            businessId,
            tab: _tab,
            search: _search.text.trim(),
            providerId: _providerId,
            cursor: reset ? null : _nextCursor,
          );
      if (!mounted || requestId != _requestId) return;
      setState(() {
        _items = reset ? page.data : [..._items, ...page.data];
        _nextCursor = page.nextCursor;
        _loading = false;
        _loadingMore = false;
        _error = null;
      });
    } on ApiException catch (error) {
      if (!mounted || requestId != _requestId) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        if (reset) {
          if (error.statusCode == 404) {
            // Smart Payment Rewards endpoints are not deployed on this
            // backend yet; show an empty inbox instead of an error screen.
            _items = const [];
            _nextCursor = null;
            _error = null;
          } else {
            _error = error;
          }
        }
      });
    } catch (error) {
      if (!mounted || requestId != _requestId) return;
      setState(() {
        _loading = false;
        _loadingMore = false;
        if (reset) _error = error;
      });
    }
  }

  String? _routeProvider;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final rawProvider = GoRouterState.of(context)
        .uri
        .queryParameters['provider']
        ?.trim()
        .toLowerCase();
    final provider = rawProvider == null || rawProvider.isEmpty ? null : rawProvider;
    if (provider != _routeProvider) {
      _routeProvider = provider;
      if (_providerId != provider) {
        _providerId = provider;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _load();
        });
      }
    }
  }

  void _onSearchChanged(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () => _load());
  }

  Future<void> _showFilters() async {
    final l10n = AppLocalizations.of(context);
    final providers = ref.read(paymentProviderRegistryProvider).providers;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.ownerPaymentProvider,
                style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  ChoiceChip(
                    label: Text(l10n.ownerAll),
                    selected: _providerId == null,
                    onSelected: (_) {
                      setState(() => _providerId = null);
                      Navigator.of(sheetContext).pop();
                      _load();
                    },
                  ),
                  ...providers.map(
                    (provider) => ChoiceChip(
                      label: Text(provider.name),
                      selected: _providerId == provider.id,
                      onSelected: (_) {
                        setState(() => _providerId = provider.id);
                        Navigator.of(sheetContext).pop();
                        _load();
                      },
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final summaryAsync = ref.watch(ownerPaymentSummaryProvider);
    ref.listen<int>(ownerPaymentsRefreshProvider, (_, _) => _load());

    final tabs = <(String?, String)>[
      (null, l10n.ownerTabAll),
      ('VERIFIED', l10n.ownerTabVerified),
      ('PENDING', l10n.ownerTabPending),
      ('UNMATCHED', l10n.ownerTabUnmatched),
      ('FAILED', l10n.ownerTabFailed),
      ('DUPLICATE', l10n.ownerTabDuplicate),
      ('IGNORED', l10n.ownerTabIgnored),
    ];

    return Scaffold(
      body: Column(
        children: [
          OwnerTopBar(
            title: l10n.ownerPaymentInbox,
            showBusiness: false,
            actions: [
              IconButton(
                tooltip: l10n.scanPaymentButton,
                onPressed: () => context.push('/owner/scan-payment'),
                icon: const Icon(Icons.qr_code_scanner_rounded),
              ),
              IconButton(
                tooltip: l10n.ownerPaymentManagement,
                onPressed: () => context.push('/owner/payment-management'),
                icon: const Icon(Icons.dashboard_customize_outlined),
              ),
              IconButton(
                tooltip: l10n.ownerPaymentSettings,
                onPressed: () => context.push('/owner/payment-settings'),
                icon: const Icon(Icons.tune_rounded),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _search,
                    onChanged: _onSearchChanged,
                    textInputAction: TextInputAction.search,
                    decoration: InputDecoration(
                      hintText: l10n.ownerPaymentSearchHint,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                      suffixIcon: _search.text.isEmpty
                          ? null
                          : IconButton(
                              icon: const Icon(Icons.close_rounded, size: 18),
                              onPressed: () {
                                _search.clear();
                                _load();
                              },
                            ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filledTonal(
                  tooltip: l10n.ownerPaymentProvider,
                  onPressed: _showFilters,
                  icon: Icon(
                    _providerId == null ? Icons.filter_list_rounded : Icons.filter_list_off_rounded,
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: () => context.push('/owner/scan-payment'),
                icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                label: Text(l10n.scanPaymentButton),
              ),
            ),
          ),
          summaryAsync.when(
            data: (summary) => Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Row(
                children: [
                  Expanded(
                    child: _SummaryChip(
                      label: l10n.ownerPaymentsToday,
                      value: '${summary.todayDetected}',
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _SummaryChip(
                      label: l10n.ownerPendingReview,
                      value: '${summary.pendingReview}',
                      color: AppPalette.warning,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _SummaryChip(
                      label: l10n.ownerCoinsAwardedToday,
                      value: '${summary.todayCoinsAwarded}',
                      color: AppPalette.success,
                    ),
                  ),
                ],
              ),
            ),
            loading: () => const SizedBox.shrink(),
            error: (_, _) => const SizedBox.shrink(),
          ),
          SizedBox(
            height: 42,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 20),
              itemCount: tabs.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, index) {
                final item = tabs[index];
                final selected = _tab == item.$1;
                return ChoiceChip(
                  label: Text(item.$2),
                  selected: selected,
                  onSelected: (_) {
                    if (_tab == item.$1) return;
                    setState(() => _tab = item.$1);
                    _load();
                  },
                );
              },
            ),
          ),
          const SizedBox(height: 6),
          Expanded(
            child: businessId == null
                ? OwnerEmptyState(
                    icon: Icons.storefront_outlined,
                    title: l10n.ownerNoBusiness,
                    body: l10n.ownerNoBusinessBody,
                  )
                : _error != null
                    ? ErrorView(message: messageForError(context, _error!), onRetry: _load)
                    : _loading
                        ? const OwnerSkeletonList()
                        : RefreshIndicator(
                            onRefresh: () async {
                              ref.read(ownerPaymentsRefreshProvider.notifier).state++;
                              await ref
                                  .read(ownerPaymentControllerProvider.notifier)
                                  .drainIncoming()
                                  .catchError((_) {});
                              await _load();
                            },
                            child: _items.isEmpty
                                ? ListView(
                                    children: [
                                      const SizedBox(height: 80),
                                      OwnerEmptyState(
                                        icon: Icons.payments_outlined,
                                        title: l10n.ownerNoPayments,
                                        body: l10n.ownerNoPaymentsBody,
                                      ),
                                    ],
                                  )
                                : ListView.separated(
                                    padding: const EdgeInsets.fromLTRB(20, 6, 20, 28),
                                    itemCount: _items.length + (_nextCursor != null ? 1 : 0),
                                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                                    itemBuilder: (context, index) {
                                      if (index == _items.length) {
                                        return Padding(
                                          padding: const EdgeInsets.only(top: 8),
                                          child: OutlinedButton(
                                            onPressed: _loadingMore ? null : () => _load(reset: false),
                                            child: _loadingMore
                                                ? const SizedBox(
                                                    width: 18,
                                                    height: 18,
                                                    child: CircularProgressIndicator(strokeWidth: 2),
                                                  )
                                                : Text(l10n.ownerViewAll),
                                          ),
                                        );
                                      }
                                      return PaymentCard(item: _items[index]);
                                    },
                                  ),
                          ),
          ),
        ],
      ),
    );
  }
}

class _SummaryChip extends StatelessWidget {
  const _SummaryChip({required this.label, required this.value, this.color});

  final String label;
  final String value;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return OwnerCard(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: color ?? theme.colorScheme.primary,
            ),
          ),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.labelSmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
              fontSize: 10.5,
            ),
          ),
        ],
      ),
    );
  }
}

class PaymentCard extends StatelessWidget {
  const PaymentCard({super.key, required this.item});

  final PaymentItem item;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final statusColor = OwnerBadge.colorFor(item.status);
    final initial = item.providerName.isNotEmpty ? item.providerName[0].toUpperCase() : 'P';

    return OwnerCard(
      onTap: () => context.push('/owner/payments/${item.id}'),
      padding: const EdgeInsets.all(14),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                width: 42,
                height: 42,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: theme.colorScheme.primary.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Text(
                  initial,
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: theme.colorScheme.primary,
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
                      item.customerName ?? item.customerPhone ?? l10n.ownerUnknownCustomer,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${item.providerName} · ${item.transactionRef ?? '—'}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    OwnerFormat.etb(item.amountEtb),
                    style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                  ),
                  if (item.coinsAwarded > 0)
                    Text(
                      '+${item.coinsAwarded} ${l10n.commonCoins}',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: AppPalette.success,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    OwnerBadge(
                      '${l10n.ownerPaymentStatus}: ${paymentWorkflowStatusLabel(l10n, item)}',
                      color: item.isRewarded ? AppPalette.success : statusColor,
                    ),
                    if (item.isRewarded || item.isNoReward || item.isRewardFailed)
                      OwnerBadge(
                        '${l10n.ownerRewardStatus}: ${rewardStatusLabel(l10n, item.rewardStatus)}',
                        color: OwnerBadge.colorFor(item.rewardStatus),
                      ),
                    if (!item.isVerified) OwnerBadge(item.verificationStatus),
                    if (item.autoMatchedByName)
                      OwnerBadge(l10n.ownerAutoMatchedByName, color: AppPalette.info),
                    if (item.source != 'SMS' || item.scannedAt != null)
                      OwnerBadge(
                        scanStatusLabel(l10n, item.scanStatus),
                        color: scanStatusColor(item.scanStatus),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                OwnerFormat.dateTime(item.receivedAt),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
