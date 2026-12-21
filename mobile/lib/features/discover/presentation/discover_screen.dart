import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/discover_controller.dart';
import '../domain/business.dart';

/// Business directory with search, category chips and premium business cards.
class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends ConsumerState<DiscoverScreen> {
  final _search = TextEditingController();
  String _category = 'all';

  static const _categories = [
    'all',
    'hotel',
    'restaurant',
    'cafe',
    'shop',
    'other',
  ];

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  String _categoryLabel(AppLocalizations l10n, String category) =>
      switch (category) {
        'hotel' => l10n.categoryHotel,
        'restaurant' => l10n.categoryRestaurant,
        'cafe' => l10n.categoryCafe,
        'shop' => l10n.categoryShop,
        'other' => l10n.categoryOther,
        _ => l10n.categoryAll,
      };

  bool _matchesCategory(Business business) {
    if (_category == 'all') return true;
    const known = {'hotel', 'restaurant', 'cafe', 'shop'};
    if (_category == 'other') return !known.contains(business.categorySlug);
    return business.categorySlug == _category;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businesses = ref.watch(discoverControllerProvider);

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
            child: TextField(
              controller: _search,
              autocorrect: false,
              textInputAction: TextInputAction.search,
              onSubmitted: (value) =>
                  ref.read(discoverControllerProvider.notifier).search(value),
              decoration: InputDecoration(
                hintText: l10n.discoverSearchHint,
                prefixIcon: const Icon(Icons.search_rounded, size: 20),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.close_rounded, size: 20),
                  onPressed: () {
                    _search.clear();
                    ref.read(discoverControllerProvider.notifier).search('');
                  },
                ),
              ),
            ),
          ),
          SizedBox(
            height: 46,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.gutter),
              itemCount: _categories.length,
              separatorBuilder: (_, _) => const SizedBox(width: AppSpace.sm),
              itemBuilder: (context, index) {
                final category = _categories[index];
                final selected = _category == category;
                return ChoiceChip(
                  label: Text(_categoryLabel(l10n, category)),
                  selected: selected,
                  onSelected: (_) => setState(() => _category = category),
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
          ),
          Expanded(
            child: AsyncView<List<Business>>(
              value: businesses,
              onRetry: () => ref
                  .read(discoverControllerProvider.notifier)
                  .search(_search.text),
              loading: const Padding(
                padding: EdgeInsets.fromLTRB(
                  AppSpace.gutter,
                  AppSpace.lg,
                  AppSpace.gutter,
                  0,
                ),
                child: SkeletonList(count: 5, height: 78),
              ),
              builder: (context, items) {
                final filtered = items.where(_matchesCategory).toList();
                if (filtered.isEmpty) {
                  return AppEmptyState(
                    icon: Icons.storefront_outlined,
                    title: l10n.discoverEmpty,
                    body: l10n.discoverEmptyBody,
                  );
                }

                return RefreshIndicator(
                  onRefresh: () => ref
                      .read(discoverControllerProvider.notifier)
                      .search(_search.text),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(
                      AppSpace.gutter,
                      AppSpace.md,
                      AppSpace.gutter,
                      96,
                    ),
                    itemCount: filtered.length,
                    separatorBuilder: (_, _) =>
                        const SizedBox(height: AppSpace.md),
                    itemBuilder: (context, index) {
                      final business = filtered[index];
                      return BusinessCard(
                        name: business.name,
                        metaLabel: [
                          business.category,
                          business.city,
                        ].whereType<String>().join(' · '),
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
        ],
      ),
    );
  }
}
