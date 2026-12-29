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

class OwnerCampaignsScreen extends ConsumerWidget {
  const OwnerCampaignsScreen({super.key});

  Future<void> _openEditor(
    BuildContext context,
    WidgetRef ref,
    String businessId,
    Campaign? existing,
  ) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _CampaignEditorSheet(businessId: businessId, existing: existing),
    );
    if (changed == true) ref.read(ownerRefreshProvider.notifier).state++;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerCampaignsProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerCampaignsTitle)),
      floatingActionButton: businessId == null
          ? null
          : FloatingActionButton.extended(
              onPressed: () => _openEditor(context, ref, businessId, null),
              icon: const Icon(Icons.add_rounded),
              label: Text(l10n.ownerAddCampaign),
            ),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<Paged<Campaign>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, page) {
                if (page.data.isEmpty) {
                  return OwnerEmptyState(
                    icon: Icons.campaign_outlined,
                    title: l10n.ownerNoCampaigns,
                    action: FilledButton.icon(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 46)),
                      onPressed: () => _openEditor(context, ref, businessId, null),
                      icon: const Icon(Icons.add_rounded),
                      label: Text(l10n.ownerAddCampaign),
                    ),
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 96),
                    itemCount: page.data.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) {
                      final item = page.data[index];
                      return OwnerCard(
                        onTap: () => _openEditor(context, ref, businessId, item),
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Icon(Icons.campaign_rounded, color: theme.colorScheme.primary),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    '${item.type} · ×${item.multiplier}',
                                    style: theme.textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                                OwnerBadge(item.status),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Text(
                              '${OwnerFormat.dateTime(item.startsAt)} → ${OwnerFormat.dateTime(item.endsAt)}',
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                              ),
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

class _CampaignEditorSheet extends ConsumerStatefulWidget {
  const _CampaignEditorSheet({required this.businessId, this.existing});

  final String businessId;
  final Campaign? existing;

  @override
  ConsumerState<_CampaignEditorSheet> createState() => _CampaignEditorSheetState();
}

class _CampaignEditorSheetState extends ConsumerState<_CampaignEditorSheet> {
  late String _type;
  late String _status;
  late final TextEditingController _multiplier;
  late DateTime _startsAt;
  late DateTime _endsAt;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final c = widget.existing;
    _type = c?.type ?? 'MULTIPLIER';
    _status = c?.status ?? 'ACTIVE';
    _multiplier = TextEditingController(text: c?.multiplier ?? '2.00');
    _startsAt = c?.startsAt ?? DateTime.now().toUtc();
    _endsAt = c?.endsAt ?? DateTime.now().toUtc().add(const Duration(days: 7));
  }

  @override
  void dispose() {
    _multiplier.dispose();
    super.dispose();
  }

  Future<void> _pickDate({required bool start}) async {
    final now = OwnerFormat.addis(DateTime.now().toUtc());
    final current = OwnerFormat.addis(start ? _startsAt : _endsAt);
    final picked = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: DateTime(now.year - 1),
      lastDate: DateTime(now.year + 3),
    );
    if (picked == null || !mounted) return;
    final utc = DateTime.utc(picked.year, picked.month, picked.day)
        .subtract(const Duration(hours: 3));
    setState(() {
      if (start) {
        _startsAt = utc;
        if (_endsAt.isBefore(_startsAt)) _endsAt = _startsAt.add(const Duration(days: 7));
      } else {
        _endsAt = utc.add(const Duration(days: 1)).subtract(const Duration(seconds: 1));
      }
    });
  }

  Future<void> _save() async {
    final l10n = AppLocalizations.of(context);
    final value = double.tryParse(_multiplier.text.trim());
    if (value == null || value <= 0 || value > 99 || !_endsAt.isAfter(_startsAt)) {
      setState(() => _error = l10n.ownerRuleValidation);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final api = ref.read(ownerApiProvider);
      final body = {
        'type': _type,
        'multiplier': value.toStringAsFixed(2),
        'startsAt': _startsAt.toIso8601String(),
        'endsAt': _endsAt.toIso8601String(),
        'status': _status,
      };
      if (widget.existing == null) {
        await api.createCampaign(widget.businessId, body);
      } else {
        await api.updateCampaign(widget.businessId, widget.existing!.id, body);
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final l10n = AppLocalizations.of(context);
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerDelete,
      message: l10n.ownerDeleteCampaignConfirm,
      confirmLabel: l10n.ownerDelete,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted || widget.existing == null) return;
    setState(() => _busy = true);
    try {
      await ref.read(ownerApiProvider).deleteCampaign(widget.businessId, widget.existing!.id);
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 16, 20, 16 + bottomInset),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      widget.existing == null ? l10n.ownerAddCampaign : l10n.ownerEdit,
                      style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(false),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  ActionChip(
                    label: Text(l10n.ownerPresetDouble),
                    onPressed: () => setState(() {
                      _type = 'MULTIPLIER';
                      _multiplier.text = '2.00';
                    }),
                  ),
                  ActionChip(
                    label: Text(l10n.ownerPresetBirthday),
                    onPressed: () => setState(() {
                      _type = 'BONUS_COINS';
                      _multiplier.text = '1.00';
                    }),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      initialValue: _type,
                      decoration: InputDecoration(labelText: l10n.ownerCampaignType),
                      items: const ['MULTIPLIER', 'BONUS_COINS']
                          .map((t) => DropdownMenuItem(value: t, child: Text(t)))
                          .toList(),
                      onChanged: (value) => setState(() => _type = value ?? 'MULTIPLIER'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      initialValue: _status,
                      decoration: InputDecoration(labelText: l10n.ownerCampaignStatus),
                      items: const ['ACTIVE', 'DRAFT', 'ENDED']
                          .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                          .toList(),
                      onChanged: (value) => setState(() => _status = value ?? 'ACTIVE'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _multiplier,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: l10n.ownerCampaignMultiplier),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                      onPressed: () => _pickDate(start: true),
                      child: Text('${l10n.ownerCampaignStart}: ${OwnerFormat.date(_startsAt)}'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                      onPressed: () => _pickDate(start: false),
                      child: Text('${l10n.ownerCampaignEnd}: ${OwnerFormat.date(_endsAt)}'),
                    ),
                  ),
                ],
              ),
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
              ],
              const SizedBox(height: 14),
              FilledButton(
                onPressed: _busy ? null : _save,
                child: Text(_busy ? l10n.ownerSaving : l10n.ownerSave),
              ),
              if (widget.existing != null) ...[
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _busy ? null : _delete,
                  style: TextButton.styleFrom(foregroundColor: AppPalette.danger),
                  child: Text(l10n.ownerDelete),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
