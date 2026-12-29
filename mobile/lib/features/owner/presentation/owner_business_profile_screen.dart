import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerBusinessProfileScreen extends ConsumerStatefulWidget {
  const OwnerBusinessProfileScreen({super.key});

  @override
  ConsumerState<OwnerBusinessProfileScreen> createState() => _OwnerBusinessProfileScreenState();
}

class _OwnerBusinessProfileScreenState extends ConsumerState<OwnerBusinessProfileScreen> {
  final _name = TextEditingController();
  final _city = TextEditingController();
  final _address = TextEditingController();
  final _description = TextEditingController();
  final _logoUrl = TextEditingController();
  final _prefix = TextEditingController();
  String _category = 'other';
  bool _initialized = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_name, _city, _address, _description, _logoUrl, _prefix]) {
      c.dispose();
    }
    super.dispose();
  }

  void _sync(OwnerBusiness business) {
    if (_initialized) return;
    _initialized = true;
    _name.text = business.name;
    _city.text = business.city ?? '';
    _address.text = business.address ?? '';
    _description.text = business.description ?? '';
    _logoUrl.text = business.logoUrl ?? '';
    _prefix.text = business.customerIdPrefix ?? '';
    _category = const ['hotel', 'restaurant', 'cafe', 'shop', 'other']
            .contains(business.category)
        ? business.category!
        : 'other';
  }

  Future<void> _save() async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final name = _name.text.trim();
    final prefix = _prefix.text.trim().toUpperCase();
    final logo = _logoUrl.text.trim();
    if (name.length < 2 ||
        (prefix.isNotEmpty && !RegExp(r'^[A-Z]{2}$').hasMatch(prefix)) ||
        (logo.isNotEmpty && !RegExp(r'^https?://\S+$').hasMatch(logo))) {
      setState(() => _error = l10n.ownerRuleValidation);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(ownerApiProvider).updateBusiness(businessId, {
        'name': name,
        'category': _category,
        if (_city.text.trim().isNotEmpty) 'city': _city.text.trim(),
        if (_address.text.trim().isNotEmpty) 'address': _address.text.trim(),
        if (_description.text.trim().isNotEmpty) 'description': _description.text.trim(),
        if (logo.isNotEmpty) 'logoUrl': logo,
        if (prefix.isNotEmpty) 'customerIdPrefix': prefix,
      });
      if (mounted) {
        ownerSnack(context, l10n.ownerProfileSaved);
        ref.read(ownerRefreshProvider.notifier).state++;
      }
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _field(TextEditingController controller, String label, {int maxLines = 1}) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: TextField(
          controller: controller,
          maxLines: maxLines,
          decoration: InputDecoration(labelText: label),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerBusinessProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerBusinessProfileTitle)),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<OwnerBusiness>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, business) {
                _sync(business);
                return ListView(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                  children: [
                    OwnerCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            l10n.ownerBusinessProfileTitle,
                            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            '${business.status} · ${business.id}',
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                            ),
                          ),
                          const SizedBox(height: 14),
                          _field(_name, l10n.ownerBusinessName),
                          DropdownButtonFormField<String>(
                            initialValue: _category,
                            decoration: InputDecoration(labelText: l10n.ownerCategory),
                            items: const ['hotel', 'restaurant', 'cafe', 'shop', 'other']
                                .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                                .toList(),
                            onChanged: (value) => setState(() => _category = value ?? 'other'),
                          ),
                          const SizedBox(height: 10),
                          _field(_city, l10n.ownerCity),
                          _field(_address, l10n.ownerAddress),
                          _field(_description, l10n.ownerDescription, maxLines: 3),
                          _field(_logoUrl, l10n.ownerLogoUrl),
                          _field(_prefix, l10n.ownerPrefix),
                          if (_error != null) ...[
                            const SizedBox(height: 4),
                            Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
                          ],
                          const SizedBox(height: 12),
                          FilledButton(
                            onPressed: _busy ? null : _save,
                            child: Text(_busy ? l10n.ownerSaving : l10n.ownerSave),
                          ),
                        ],
                      ),
                    ),
                  ],
                );
              },
            ),
    );
  }
}
