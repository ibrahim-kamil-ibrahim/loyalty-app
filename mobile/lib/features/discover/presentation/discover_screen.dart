import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/discover_controller.dart';
import '../domain/business.dart';

/// Business directory with search and category chips.
class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends ConsumerState<DiscoverScreen> {
  final _search = TextEditingController();
  String _category = 'all';

  static const _categories = ['all', 'hotel', 'restaurant', 'cafe', 'shop', 'other'];

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  String _categoryLabel(AppLocalizations l10n, String category) => switch (category) {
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
    final businesses = ref.watch(discoverControllerProvider);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.discoverTitle)),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
            child: TextField(
              controller: _search,
              textInputAction: TextInputAction.search,
              onSubmitted: (value) =>
                  ref.read(discoverControllerProvider.notifier).search(value),
              decoration: InputDecoration(
                hintText: l10n.discoverSearchHint,
                prefixIcon: const Icon(Icons.search_rounded),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.close_rounded),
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
              padding: const EdgeInsets.symmetric(horizontal: 20),
              itemCount: _categories.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, index) {
                final category = _categories[index];
                final selected = _category == category;
                return ChoiceChip(
                  label: Text(_categoryLabel(l10n, category)),
                  selected: selected,
                  onSelected: (_) => setState(() => _category = category),
                  selectedColor: AppColors.navy,
                  labelStyle: TextStyle(
                    color: selected ? Colors.white : AppColors.navy,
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
              onRetry: () => ref.read(discoverControllerProvider.notifier).search(_search.text),
              builder: (context, items) {
                final filtered = items.where(_matchesCategory).toList();
                if (filtered.isEmpty) {
                  return EmptyState(
                    icon: Icons.storefront_outlined,
                    title: l10n.discoverEmpty,
                    body: l10n.discoverEmptyBody,
                  );
                }

                return RefreshIndicator(
                  onRefresh: () =>
                      ref.read(discoverControllerProvider.notifier).search(_search.text),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
                    itemCount: filtered.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) =>
                        _BusinessCard(business: filtered[index]),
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

class _BusinessCard extends StatelessWidget {
  const _BusinessCard({required this.business});

  final Business business;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return AppCard(
      onTap: () => context.push('/business/${business.id}', extra: business),
      child: Row(
        children: [
          Container(
            width: 50,
            height: 50,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [AppColors.navy, AppColors.navySoft],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              borderRadius: BorderRadius.circular(15),
            ),
            child: Text(
              business.name.isEmpty ? '?' : business.name.substring(0, 1).toUpperCase(),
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
                  business.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 2),
                Text(
                  [business.category, business.city].whereType<String>().join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.5),
                  ),
                ),
              ],
            ),
          ),
          Icon(Icons.chevron_right_rounded, color: AppColors.navy.withValues(alpha: 0.3)),
        ],
      ),
    );
  }
}
