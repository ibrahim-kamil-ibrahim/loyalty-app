import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../wallet/application/wallets_controller.dart';
import '../application/discover_controller.dart';
import '../domain/business.dart';
import 'business_format.dart';

/// Business discovery: server-driven search, category chips, filter/sort sheet
/// and cursor-paginated results.
class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends ConsumerState<DiscoverScreen> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _submitSearch(String value) {
    ref.read(discoverQueryProvider.notifier).setSearch(value);
    FocusScope.of(context).unfocus();
  }

  void _clearSearch() {
    _search.clear();
    ref.read(discoverQueryProvider.notifier).setSearch('');
    setState(() {});
  }

  void _clearAll() {
    _search.clear();
    ref.read(discoverQueryProvider.notifier).clearAll();
    setState(() {});
  }

  Future<void> _refresh() async {
    ref.invalidate(discoverCategoriesProvider);
    await ref.read(discoverControllerProvider.notifier).refresh();
  }

  void _openFilters() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _DiscoverFilterSheet(),
    );
  }

  String _metaLabel(AppLocalizations l10n, Business business) {
    final parts = <String>[
      businessCategoryLabel(l10n, business.categorySlug),
      if (business.city != null && business.city!.trim().isNotEmpty)
        business.city!.trim(),
      if (business.coinRule != null)
        coinRuleShortSummary(l10n, business.coinRule!),
    ];
    return parts.join(' · ');
  }

  void _loadMore() {
    ref.read(discoverControllerProvider.notifier).loadMore();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final query = ref.watch(discoverQueryProvider);
    final businesses = ref.watch(discoverControllerProvider);
    final categories = ref.watch(discoverCategoriesProvider);
    final wallets = ref.watch(walletsControllerProvider).value?.wallets ?? const [];
    final joinedIds = {for (final wallet in wallets) wallet.businessId};

    return Scaffold(
      appBar: AppHeader(title: l10n.discoverTitle),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.gutter,
              AppSpace.xs,
              AppSpace.gutter,
              AppSpace.sm,
            ),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _search,
                    autocorrect: false,
                    textInputAction: TextInputAction.search,
                    onChanged: (_) => setState(() {}),
                    onSubmitted: _submitSearch,
                    decoration: InputDecoration(
                      hintText: l10n.discoverSearchHint,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                      suffixIcon: _search.text.isEmpty
                          ? null
                          : IconButton(
                              tooltip: l10n.discoverClear,
                              icon: const Icon(Icons.close_rounded, size: 20),
                              onPressed: _clearSearch,
                            ),
                    ),
                  ),
                ),
                const SizedBox(width: AppSpace.sm),
                Badge(
                  smallSize: 9,
                  isLabelVisible: query.hasFilters || query.hasCustomSort,
                  child: IconButton.filledTonal(
                    tooltip: l10n.discoverFilterSort,
                    icon: const Icon(Icons.tune_rounded, size: 20),
                    onPressed: _openFilters,
                  ),
                ),
              ],
            ),
          ),
          SizedBox(
            height: 46,
            child: categories.when(
              data: (items) => ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: AppSpace.gutter),
                itemCount: items.length + 1,
                separatorBuilder: (_, _) => const SizedBox(width: AppSpace.sm),
                itemBuilder: (context, index) {
                  final isAll = index == 0;
                  final key = isAll ? null : items[index - 1].key;
                  final selected = query.category == key;
                  return ChoiceChip(
                    label: Text(
                      isAll ? l10n.categoryAll : businessCategoryLabel(l10n, key),
                    ),
                    selected: selected,
                    onSelected: (_) => ref
                        .read(discoverQueryProvider.notifier)
                        .setCategory(key),
                    selectedColor: theme.colorScheme.primary,
                    labelStyle: TextStyle(
                      color: selected
                          ? theme.colorScheme.onPrimary
                          : theme.colorScheme.onSurface.withValues(alpha: 0.7),
                      fontWeight: FontWeight.w600,
                      fontSize: 13,
                    ),
                    showCheckmark: false,
                  );
                },
              ),
              loading: () => ListView.separated(
                scrollDirection: Axis.horizontal,
                physics: const NeverScrollableScrollPhysics(),
                padding: const EdgeInsets.symmetric(horizontal: AppSpace.gutter),
                itemCount: 4,
                separatorBuilder: (_, _) => const SizedBox(width: AppSpace.sm),
                itemBuilder: (_, _) => Container(
                  width: 76,
                  decoration: BoxDecoration(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.06),
                    borderRadius: BorderRadius.circular(AppRadius.pill),
                  ),
                ),
              ),
              error: (_, _) => const SizedBox.shrink(),
            ),
          ),
          if (query.hasActive)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.gutter),
              child: Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: _clearAll,
                  icon: const Icon(Icons.restart_alt_rounded, size: 16),
                  label: Text(l10n.discoverClear),
                ),
              ),
            )
          else
            const SizedBox(height: AppSpace.xs),
          Expanded(
            child: NotificationListener<ScrollNotification>(
              onNotification: (notification) {
                if (notification.metrics.pixels >=
                    notification.metrics.maxScrollExtent - 240) {
                  _loadMore();
                }
                return false;
              },
              child: AsyncView<DiscoverState>(
                value: businesses,
                onRetry: () => ref.invalidate(discoverControllerProvider),
                loading: ListView(
                  physics: const NeverScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(
                    AppSpace.gutter,
                    AppSpace.lg,
                    AppSpace.gutter,
                    0,
                  ),
                  children: const [SkeletonList(count: 4, height: 78)],
                ),
                builder: (context, state) {
                  if (state.items.isEmpty) {
                    return RefreshIndicator(
                      onRefresh: _refresh,
                      child: ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        children: [
                          const SizedBox(height: AppSpace.xxl),
                          AppEmptyState(
                            icon: Icons.storefront_outlined,
                            title: l10n.discoverEmpty,
                            body: l10n.discoverEmptyBody,
                            action: query.hasActive
                                ? OutlinedButton(
                                    onPressed: _clearAll,
                                    child: Text(l10n.discoverClear),
                                  )
                                : null,
                          ),
                        ],
                      ),
                    );
                  }

                  return RefreshIndicator(
                    onRefresh: _refresh,
                    child: ListView.separated(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(
                        AppSpace.gutter,
                        AppSpace.md,
                        AppSpace.gutter,
                        96,
                      ),
                      itemCount: state.items.length + 1,
                      separatorBuilder: (_, _) =>
                          const SizedBox(height: AppSpace.md),
                      itemBuilder: (context, index) {
                        if (index == state.items.length) {
                          return _LoadMoreFooter(
                            state: state,
                            onLoadMore: _loadMore,
                          );
                        }
                        final business = state.items[index];
                        return BusinessCard(
                          name: business.name,
                          logoUrl: business.logoUrl,
                          metaLabel: _metaLabel(l10n, business),
                          detailsLabel: discoverServicesSummary(l10n, business),
                          joinedBadge: joinedIds.contains(business.id)
                              ? l10n.joinedBadge
                              : null,
                          onTap: () => context.push(
                            '/business/${business.id}',
                            extra: business,
                          ),
                        );
                      },
                    ),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LoadMoreFooter extends StatelessWidget {
  const _LoadMoreFooter({required this.state, required this.onLoadMore});

  final DiscoverState state;
  final VoidCallback onLoadMore;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    if (state.loadingMore) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpace.md),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: AppSpace.sm),
            Text(l10n.discoverLoadingMore, style: theme.textTheme.bodySmall),
          ],
        ),
      );
    }

    if (state.loadMoreError != null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpace.md),
        child: Column(
          children: [
            Text(
              messageForError(context, state.loadMoreError!),
              textAlign: TextAlign.center,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
            const SizedBox(height: AppSpace.xs),
            TextButton(
              onPressed: onLoadMore,
              child: Text(l10n.commonRetry),
            ),
          ],
        ),
      );
    }

    if (state.hasMore) {
      return Center(
        child: TextButton(
          onPressed: onLoadMore,
          child: Text(l10n.discoverLoadMore),
        ),
      );
    }

    return const SizedBox(height: AppSpace.sm);
  }
}

class _DiscoverFilterSheet extends ConsumerWidget {
  const _DiscoverFilterSheet();

  Widget _label(ThemeData theme, String text) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpace.sm),
        child: Text(
          text,
          style: theme.textTheme.labelLarge?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
      );

  Widget _sortChip(
    AppLocalizations l10n,
    DiscoverQuery query,
    DiscoverQueryNotifier notifier,
    String label,
    DiscoverSort sort,
  ) {
    return ChoiceChip(
      label: Text(label),
      selected: query.sortBy == sort,
      onSelected: (_) => notifier.setSort(sort),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final query = ref.watch(discoverQueryProvider);
    final notifier = ref.read(discoverQueryProvider.notifier);
    final nameSort = query.sortBy == DiscoverSort.name;

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(
          AppSpace.gutter,
          0,
          AppSpace.gutter,
          AppSpace.lg,
        ),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      l10n.discoverFilterSort,
                      style: theme.textTheme.titleMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: l10n.commonClose,
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
              const SizedBox(height: AppSpace.sm),
              _label(theme, l10n.discoverJoinedFilter),
              Wrap(
                spacing: AppSpace.sm,
                runSpacing: AppSpace.sm,
                children: [
                  ChoiceChip(
                    label: Text(l10n.discoverJoinedAny),
                    selected: query.joined == null,
                    onSelected: (_) => notifier.setJoined(null),
                  ),
                  ChoiceChip(
                    label: Text(l10n.discoverJoinedOnly),
                    selected: query.joined == true,
                    onSelected: (_) => notifier.setJoined(true),
                  ),
                  ChoiceChip(
                    label: Text(l10n.discoverNotJoinedOnly),
                    selected: query.joined == false,
                    onSelected: (_) => notifier.setJoined(false),
                  ),
                ],
              ),
              const SizedBox(height: AppSpace.md),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                title: Text(l10n.discoverAffordableOnly),
                value: query.affordable == true,
                onChanged: (value) => notifier.setAffordable(value ? true : null),
              ),
              const SizedBox(height: AppSpace.md),
              _label(theme, l10n.discoverSortBy),
              Wrap(
                spacing: AppSpace.sm,
                runSpacing: AppSpace.sm,
                children: [
                  _sortChip(
                    l10n,
                    query,
                    notifier,
                    l10n.discoverSortName,
                    DiscoverSort.name,
                  ),
                  _sortChip(
                    l10n,
                    query,
                    notifier,
                    l10n.discoverSortServicePrice,
                    DiscoverSort.servicePrice,
                  ),
                  _sortChip(
                    l10n,
                    query,
                    notifier,
                    l10n.discoverSortEtbPerCoin,
                    DiscoverSort.etbPerCoin,
                  ),
                  _sortChip(
                    l10n,
                    query,
                    notifier,
                    l10n.discoverSortJoinBonus,
                    DiscoverSort.joinBonus,
                  ),
                ],
              ),
              const SizedBox(height: AppSpace.lg),
              _label(theme, l10n.discoverSortDirection),
              Wrap(
                spacing: AppSpace.sm,
                runSpacing: AppSpace.sm,
                children: [
                  ChoiceChip(
                    label: Text(
                      nameSort
                          ? l10n.discoverSortAToZ
                          : l10n.discoverSortLowToHigh,
                    ),
                    selected: query.sortDir == 'asc',
                    onSelected: (_) =>
                        notifier.setSort(query.sortBy, sortDir: 'asc'),
                  ),
                  ChoiceChip(
                    label: Text(
                      nameSort
                          ? l10n.discoverSortZToA
                          : l10n.discoverSortHighToLow,
                    ),
                    selected: query.sortDir == 'desc',
                    onSelected: (_) =>
                        notifier.setSort(query.sortBy, sortDir: 'desc'),
                  ),
                ],
              ),
              const SizedBox(height: AppSpace.xl),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: notifier.clearFilters,
                      icon: const Icon(Icons.restart_alt_rounded, size: 18),
                      label: Text(l10n.discoverClearFilters),
                    ),
                  ),
                  const SizedBox(width: AppSpace.md),
                  Expanded(
                    child: FilledButton(
                      onPressed: () => Navigator.of(context).pop(),
                      child: Text(l10n.discoverShowResults),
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
}
