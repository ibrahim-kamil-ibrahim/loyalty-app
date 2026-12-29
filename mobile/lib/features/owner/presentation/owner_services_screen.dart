import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerServicesScreen extends ConsumerWidget {
  const OwnerServicesScreen({super.key});

  Future<void> _openEditor(
    BuildContext context,
    WidgetRef ref,
    String businessId,
    OwnerService? existing,
  ) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _ServiceEditorSheet(businessId: businessId, existing: existing),
    );
    if (changed == true) ref.read(ownerRefreshProvider.notifier).state++;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerServicesProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerServicesTitle)),
      floatingActionButton: businessId == null
          ? null
          : FloatingActionButton.extended(
              onPressed: () => _openEditor(context, ref, businessId, null),
              icon: const Icon(Icons.add_rounded),
              label: Text(l10n.ownerAddService),
            ),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<Paged<OwnerService>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, page) {
                if (page.data.isEmpty) {
                  return OwnerEmptyState(
                    icon: Icons.design_services_outlined,
                    title: l10n.ownerNoServices,
                    action: FilledButton.icon(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 46)),
                      onPressed: () => _openEditor(context, ref, businessId, null),
                      icon: const Icon(Icons.add_rounded),
                      label: Text(l10n.ownerAddService),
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
                        child: Row(
                          children: [
                            Container(
                              width: 46,
                              height: 46,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: theme.colorScheme.primary.withValues(alpha: 0.1),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: item.imageUrl != null
                                  ? ClipRRect(
                                      borderRadius: BorderRadius.circular(10),
                                      child: Icon(Icons.design_services_rounded,
                                          color: theme.colorScheme.primary),
                                    )
                                  : Text(
                                      item.name.isEmpty ? 'S' : item.name[0].toUpperCase(),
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
                                    item.name,
                                    style: theme.textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  if (item.description != null)
                                    Text(
                                      item.description!,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: theme.textTheme.bodySmall?.copyWith(
                                        color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                                      ),
                                    ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '${OwnerFormat.coins(item.priceCoins)} · '
                                    '${item.stock == null ? l10n.serviceUnlimited : '${item.stock}'}',
                                    style: theme.textTheme.labelMedium?.copyWith(
                                      color: theme.colorScheme.primary,
                                      fontWeight: FontWeight.w700,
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
                      );
                    },
                  ),
                );
              },
            ),
    );
  }
}

class _ServiceEditorSheet extends ConsumerStatefulWidget {
  const _ServiceEditorSheet({required this.businessId, this.existing});

  final String businessId;
  final OwnerService? existing;

  @override
  ConsumerState<_ServiceEditorSheet> createState() => _ServiceEditorSheetState();
}

class _ServiceEditorSheetState extends ConsumerState<_ServiceEditorSheet> {
  late final TextEditingController _name;
  late final TextEditingController _description;
  late final TextEditingController _price;
  late final TextEditingController _stock;
  late final TextEditingController _imageUrl;
  late String _status;
  bool _busy = false;
  String? _error;
  String? _pickedImagePath;

  @override
  void initState() {
    super.initState();
    final s = widget.existing;
    _name = TextEditingController(text: s?.name ?? '');
    _description = TextEditingController(text: s?.description ?? '');
    _price = TextEditingController(text: s?.priceCoins.toString() ?? '');
    _stock = TextEditingController(text: s?.stock?.toString() ?? '');
    _imageUrl = TextEditingController(text: s?.imageUrl ?? '');
    _status = s?.status ?? 'ACTIVE';
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _price.dispose();
    _stock.dispose();
    _imageUrl.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    final picker = ImagePicker();
    final file = await picker.pickImage(source: ImageSource.gallery, maxWidth: 1400);
    if (file != null && mounted) {
      setState(() => _pickedImagePath = file.path);
    }
  }

  Future<void> _save() async {
    final l10n = AppLocalizations.of(context);
    final name = _name.text.trim();
    final price = int.tryParse(_price.text.trim());
    final stock = _stock.text.trim().isEmpty ? null : int.tryParse(_stock.text.trim());
    if (name.length < 2 || price == null || price < 1 ||
        (_stock.text.trim().isNotEmpty && (stock == null || stock < 0))) {
      setState(() => _error = l10n.ownerRuleValidation);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final api = ref.read(ownerApiProvider);
      final body = <String, dynamic>{
        'name': name,
        if (_description.text.trim().isNotEmpty) 'description': _description.text.trim(),
        'priceCoins': price,
        'status': _status,
        'stock': ?stock,
        if (_imageUrl.text.trim().isNotEmpty &&
            RegExp(r'^https?://').hasMatch(_imageUrl.text.trim()))
          'imageUrl': _imageUrl.text.trim(),
      };
      OwnerService saved;
      if (widget.existing == null) {
        saved = await api.createService(widget.businessId, body);
      } else {
        // Send null stock explicitly when unrestricted on update.
        saved = await api.updateService(widget.businessId, widget.existing!.id, {
          ...body,
          'stock': stock,
        });
      }
      if (_pickedImagePath != null) {
        await api.uploadServiceImage(widget.businessId, saved.id, _pickedImagePath!);
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final l10n = AppLocalizations.of(context);
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerDelete,
      message: l10n.ownerDeleteServiceConfirm,
      confirmLabel: l10n.ownerDelete,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted || widget.existing == null) return;
    setState(() => _busy = true);
    try {
      await ref.read(ownerApiProvider).deleteService(widget.businessId, widget.existing!.id);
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
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    widget.existing == null ? l10n.ownerAddService : l10n.ownerEdit,
                    style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  icon: const Icon(Icons.close_rounded),
                ),
              ],
            ),
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    TextField(
                      controller: _name,
                      decoration: InputDecoration(labelText: l10n.ownerServiceName),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _description,
                      maxLines: 3,
                      decoration: InputDecoration(labelText: l10n.ownerServiceDescription),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _price,
                            keyboardType: TextInputType.number,
                            decoration: InputDecoration(labelText: l10n.ownerServicePrice),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: _stock,
                            keyboardType: TextInputType.number,
                            decoration: InputDecoration(labelText: l10n.ownerServiceStock),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _imageUrl,
                      decoration: InputDecoration(labelText: l10n.ownerServiceImage),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                            onPressed: _busy ? null : _pickImage,
                            icon: const Icon(Icons.upload_rounded, size: 18),
                            label: Text(
                              _pickedImagePath == null
                                  ? l10n.ownerUploadImage
                                  : _pickedImagePath!.split(RegExp(r'[/\\]')).last,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        DropdownButton<String>(
                          value: _status,
                          items: const ['ACTIVE', 'INACTIVE']
                              .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                              .toList(),
                          onChanged: (value) => setState(() => _status = value ?? 'ACTIVE'),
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
          ],
        ),
      ),
    );
  }
}
