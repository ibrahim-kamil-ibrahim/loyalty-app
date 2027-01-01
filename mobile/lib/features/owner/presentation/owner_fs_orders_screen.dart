import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';
import 'payment_scan_labels.dart';
import 'widgets/owner_widgets.dart';

/// Owner-managed FS No (hotel Order ID) registry. Only authorized owners can
/// add/import and activate/deactivate records; payment operators select from
/// this registry and never type an arbitrary order id.
class OwnerFsOrdersScreen extends ConsumerStatefulWidget {
  const OwnerFsOrdersScreen({super.key});

  @override
  ConsumerState<OwnerFsOrdersScreen> createState() => _OwnerFsOrdersScreenState();
}

class _OwnerFsOrdersScreenState extends ConsumerState<OwnerFsOrdersScreen> {
  final TextEditingController _search = TextEditingController();
  Future<List<PaymentFsOrder>>? _future;
  String? _loadedBusinessId;
  bool _busy = false;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<List<PaymentFsOrder>> _load(String businessId) => ref
      .read(ownerApiProvider)
      .fsOrders(businessId, search: _search.text, limit: 100);

  void _reload(String businessId) {
    setState(() => _future = _load(businessId));
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final l10n = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await action();
    } on ApiException catch (error) {
      if (mounted) {
        ownerSnack(context, _errorText(l10n, error), error: true);
      }
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _errorText(AppLocalizations l10n, ApiException error) {
    if (error.isNetworkError) return l10n.commonOffline;
    return switch (error.code) {
      'FS_ORDER_ALREADY_EXISTS' => l10n.ownerFsNoDuplicate,
      'FS_ORDER_ALREADY_LINKED' => l10n.ownerFsNoAlreadyLinked,
      'INVALID_FS_NO' || 'INVALID_FS_ORDER_FIELD' => l10n.ownerFsNoOrderInfoRequired,
      _ => error.message,
    };
  }

  Future<void> _showAddDialog(String businessId, OwnerCustomer? customer) async {
    final l10n = AppLocalizations.of(context);
    final fsNo = TextEditingController();
    final guest = TextEditingController(text: customer?.displayName ?? '');
    final info = TextEditingController();
    var status = 'OPEN';
    var error = '';
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.ownerFsNoAdd),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: fsNo,
                  textCapitalization: TextCapitalization.characters,
                  decoration: InputDecoration(labelText: l10n.ownerFsNoLabel),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: guest,
                  decoration: InputDecoration(labelText: l10n.ownerFsNoGuest),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: info,
                  maxLines: 2,
                  decoration: InputDecoration(labelText: l10n.ownerFsNoInfo),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: status,
                  decoration: InputDecoration(labelText: l10n.ownerFsNoStatus),
                  items: const ['OPEN', 'CONFIRMED', 'CLOSED', 'CANCELLED']
                      .map((value) => DropdownMenuItem(value: value, child: Text(value)))
                      .toList(),
                  onChanged: (value) => setDialogState(() => status = value ?? 'OPEN'),
                ),
                if (error.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(
                    error,
                    style: Theme.of(dialogContext).textTheme.bodySmall?.copyWith(
                          color: AppPalette.danger,
                          fontWeight: FontWeight.w700,
                        ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              onPressed: () {
                if (fsNo.text.trim().isEmpty) {
                  setDialogState(() => error = l10n.ownerFsNoOrderInfoRequired);
                  return;
                }
                Navigator.of(dialogContext).pop(true);
              },
              child: Text(l10n.ownerFsNoAdd),
            ),
          ],
        ),
      ),
    );
    final fsNoValue = fsNo.text.trim();
    final guestValue = guest.text.trim();
    final infoValue = info.text.trim();
    fsNo.dispose();
    guest.dispose();
    info.dispose();
    if (submitted != true || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).createFsOrder(
            businessId,
            fsNo: fsNoValue,
            guestName: guestValue.isEmpty ? null : guestValue,
            orderInfo: infoValue.isEmpty ? null : infoValue,
            orderStatus: status,
            customerId: customer?.id,
          );
      if (mounted) {
        ownerSnack(context, l10n.ownerFsNoSaved);
        _reload(businessId);
      }
    });
  }

  Future<void> _showImportDialog(String businessId) async {
    final l10n = AppLocalizations.of(context);
    final input = TextEditingController();
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.ownerFsNoImport),
        content: SizedBox(
          width: double.maxFinite,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l10n.ownerFsNoImportHint),
              const SizedBox(height: 8),
              TextField(
                controller: input,
                maxLines: 8,
                decoration: const InputDecoration(hintText: 'FS-2027-0001, Guest Name, Room 204'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.ownerFsNoImport),
          ),
        ],
      ),
    );
    final raw = input.text;
    input.dispose();
    if (submitted != true || !mounted) return;
    final orders = <Map<String, dynamic>>[];
    for (final line in raw.split(RegExp(r'[\r\n]+'))) {
      final trimmed = line.trim();
      if (trimmed.isEmpty) continue;
      final parts = trimmed.split(RegExp(r'[,\t]')).map((part) => part.trim()).toList();
      final fsNo = parts.isNotEmpty ? parts.first : '';
      if (fsNo.isEmpty) continue;
      orders.add({
        'fsNo': fsNo,
        if (parts.length > 1 && parts[1].isNotEmpty) 'guestName': parts[1],
        if (parts.length > 2) 'orderInfo': parts.sublist(2).where((p) => p.isNotEmpty).join(' / '),
        'orderStatus': 'OPEN',
        'externalSource': 'MANUAL_IMPORT',
      });
    }
    if (orders.isEmpty) {
      if (mounted) ownerSnack(context, l10n.ownerFsNoOrderInfoRequired, error: true);
      return;
    }
    await _run(() async {
      await ref.read(ownerApiProvider).importFsOrders(businessId, orders);
      if (mounted) {
        ownerSnack(context, l10n.ownerFsNoImportDone);
        _reload(businessId);
      }
    });
  }

  Future<OwnerCustomer?> _pickCustomer(String businessId) async {
    final search = TextEditingController();
    return showModalBottomSheet<OwnerCustomer>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => _OwnerCustomerPickerSheet(
        businessId: businessId,
        api: ref.read(ownerApiProvider),
        searchController: search,
      ),
    );
  }

  Future<void> _showDetail(String businessId, PaymentFsOrder order) async {
    final l10n = AppLocalizations.of(context);
    final api = ref.read(ownerApiProvider);
    Map<String, dynamic>? detail;
    try {
      detail = await api.fsOrderDetail(businessId, order.id);
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, _errorText(l10n, error), error: true);
      return;
    }
    if (!mounted) return;
    final linked = detail['linkedPayment'] is Map
        ? Map<String, dynamic>.from(detail['linkedPayment'] as Map)
        : null;
    final audit = (detail['audit'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((row) => Map<String, dynamic>.from(row))
        .toList(growable: false);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => SafeArea(
        child: SizedBox(
          height: MediaQuery.of(sheetContext).size.height * 0.78,
          child: ListView(
            padding: const EdgeInsets.all(18),
            children: [
              Text(
                order.fsNo,
                style: Theme.of(sheetContext)
                    .textTheme
                    .titleLarge
                    ?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              OwnerCard(
                child: Column(
                  children: [
                    _KeyValue(label: l10n.ownerFsNoStatus, value: order.orderStatus),
                    _KeyValue(
                      label: l10n.ownerFsNoActive,
                      value: order.active ? l10n.ownerFsNoActive : l10n.ownerFsNoInactive,
                    ),
                    if ((order.guestName ?? order.customerName ?? '').trim().isNotEmpty)
                      _KeyValue(
                        label: l10n.ownerFsNoGuest,
                        value: order.guestName ?? order.customerName!,
                      ),
                    if ((order.customerPhone ?? '').trim().isNotEmpty)
                      _KeyValue(label: l10n.phoneLabel, value: order.customerPhone!),
                    if ((order.orderInfo ?? '').trim().isNotEmpty)
                      _KeyValue(label: l10n.ownerFsNoInfo, value: order.orderInfo!),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              OwnerSectionTitle(l10n.ownerFsNoLinkedPayment),
              OwnerCard(
                child: linked == null
                    ? Text(
                        l10n.ownerFsNoNoLinkedPayment,
                        style: Theme.of(sheetContext).textTheme.bodySmall,
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _KeyValue(
                            label: l10n.ownerTransactionRef,
                            value: linked['transactionRef'] as String? ?? l10n.scanNoReference,
                          ),
                          _KeyValue(
                            label: l10n.ownerPaymentStatus,
                            value: paymentStatusLabel(
                              l10n,
                              linked['status'] as String? ?? '',
                            ),
                          ),
                          _KeyValue(
                            label: l10n.ownerRewardStatus,
                            value: rewardStatusLabel(
                              l10n,
                              linked['rewardStatus'] as String? ?? '',
                            ),
                          ),
                          _KeyValue(
                            label: l10n.ownerEvidenceCustomerAmount,
                            value: linked['amountEtb']?.toString() ?? '',
                          ),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton.icon(
                              onPressed: linked['id'] == null
                                  ? null
                                  : () {
                                      Navigator.of(sheetContext).pop();
                                      context.push('/owner/payments/${linked['id']}');
                                    },
                              icon: const Icon(Icons.open_in_new_rounded, size: 18),
                              label: Text(l10n.ownerPaymentDetails),
                            ),
                          ),
                        ],
                      ),
              ),
              const SizedBox(height: 12),
              OwnerSectionTitle(l10n.ownerFsNoAudit),
              if (audit.isEmpty)
                Text(
                  l10n.ownerProcessingHistory,
                  style: Theme.of(sheetContext).textTheme.bodySmall,
                )
              else
                ...audit.map(
                  (row) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.history_rounded, size: 18),
                    title: Text(row['action']?.toString() ?? '—'),
                    subtitle: Text(row['createdAt']?.toString() ?? ''),
                  ),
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
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    if (businessId == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.ownerFsNoRegistryTitle)),
        body: OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness),
      );
    }
    if (_loadedBusinessId != businessId || _future == null) {
      _loadedBusinessId = businessId;
      _future = _load(businessId);
    }
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.ownerFsNoRegistryTitle),
        actions: [
          IconButton(
            tooltip: l10n.ownerFsNoImport,
            onPressed: _busy ? null : () => _showImportDialog(businessId),
            icon: const Icon(Icons.upload_file_rounded),
          ),
          IconButton(
            tooltip: l10n.ownerFsNoAdd,
            onPressed: _busy
                ? null
                : () async {
                    final customer = await _pickCustomer(businessId);
                    if (mounted) await _showAddDialog(businessId, customer);
                  },
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
            child: Text(
              l10n.ownerFsNoRegistryHint,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: TextField(
              controller: _search,
              decoration: InputDecoration(
                hintText: l10n.ownerFsNoSearchHint,
                prefixIcon: const Icon(Icons.search_rounded, size: 20),
              ),
              onChanged: (_) => _reload(businessId),
            ),
          ),
          if (_busy) const LinearProgressIndicator(),
          Expanded(
            child: FutureBuilder<List<PaymentFsOrder>>(
              future: _future,
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError) {
                  return ErrorView(
                    message: messageForError(context, snapshot.error!),
                    onRetry: () => _reload(businessId),
                  );
                }
                final orders = snapshot.data ?? const <PaymentFsOrder>[];
                if (orders.isEmpty) {
                  return RefreshIndicator(
                    onRefresh: () async => _reload(businessId),
                    child: ListView(
                      children: [
                        SizedBox(
                          height: MediaQuery.of(context).size.height * 0.45,
                          child: OwnerEmptyState(
                            icon: Icons.confirmation_number_outlined,
                            title: l10n.ownerFsNoNotFound,
                            body: l10n.ownerFsNoEmptyHint,
                            action: FilledButton.icon(
                              onPressed: () async {
                                final customer = await _pickCustomer(businessId);
                                if (mounted) await _showAddDialog(businessId, customer);
                              },
                              icon: const Icon(Icons.add_rounded, size: 18),
                              label: Text(l10n.ownerFsNoAdd),
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async => _reload(businessId),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 28),
                    itemCount: orders.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (_, index) {
                      final order = orders[index];
                      final linked = order.linkedPaymentId != null;
                      return OwnerCard(
                        padding: const EdgeInsets.all(4),
                        child: ListTile(
                          onTap: () => _showDetail(businessId, order),
                          title: Text(
                            order.fsNo,
                            style: const TextStyle(fontWeight: FontWeight.w800),
                          ),
                          subtitle: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              if ((order.guestName ?? order.customerName ?? '')
                                  .trim()
                                  .isNotEmpty)
                                Text(order.guestName ?? order.customerName!),
                              if ((order.orderInfo ?? '').trim().isNotEmpty)
                                Text(
                                  order.orderInfo!,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              const SizedBox(height: 4),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                children: [
                                  OwnerBadge(
                                    order.orderStatus,
                                    color: AppPalette.info,
                                  ),
                                  OwnerBadge(
                                    order.active ? l10n.ownerFsNoActive : l10n.ownerFsNoInactive,
                                    color: order.active ? AppPalette.success : AppPalette.warning,
                                  ),
                                  if (linked)
                                    OwnerBadge(
                                      l10n.ownerFsNoLinkedPayment,
                                      color: AppPalette.info,
                                    ),
                                ],
                              ),
                            ],
                          ),
                          trailing: Switch(
                            value: order.active,
                            onChanged: _busy
                                ? null
                                : (value) => _run(() async {
                                      await ref.read(ownerApiProvider).updateFsOrder(
                                            businessId,
                                            order.id,
                                            active: value,
                                          );
                                      if (!mounted) return;
                                      ownerSnack(this.context, l10n.ownerFsNoSaved);
                                      _reload(businessId);
                                    }),
                          ),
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

class _OwnerCustomerPickerSheet extends StatefulWidget {
  const _OwnerCustomerPickerSheet({
    required this.businessId,
    required this.api,
    required this.searchController,
  });

  final String businessId;
  final OwnerApi api;
  final TextEditingController searchController;

  @override
  State<_OwnerCustomerPickerSheet> createState() => _OwnerCustomerPickerSheetState();
}

class _OwnerCustomerPickerSheetState extends State<_OwnerCustomerPickerSheet> {
  late Future<List<OwnerCustomer>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  @override
  void dispose() {
    widget.searchController.dispose();
    super.dispose();
  }

  Future<List<OwnerCustomer>> _load() async {
    final page = await widget.api.customers(
      widget.businessId,
      limit: 50,
      search: widget.searchController.text.trim(),
    );
    return page.data;
  }

  void _reload() => setState(() => _future = _load());

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.72,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.ownerFsNoSelectCustomer,
                style: Theme.of(context)
                    .textTheme
                    .titleMedium
                    ?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: widget.searchController,
                decoration: InputDecoration(
                  hintText: l10n.ownerSearchCustomers,
                  prefixIcon: const Icon(Icons.search_rounded, size: 20),
                ),
                onChanged: (_) => _reload(),
              ),
              const SizedBox(height: 10),
              Expanded(
                child: FutureBuilder<List<OwnerCustomer>>(
                  future: _future,
                  builder: (context, snapshot) {
                    if (snapshot.connectionState == ConnectionState.waiting) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (snapshot.hasError) {
                      return ErrorView(
                        message: messageForError(context, snapshot.error!),
                        onRetry: _reload,
                      );
                    }
                    final customers = snapshot.data ?? const <OwnerCustomer>[];
                    if (customers.isEmpty) {
                      return OwnerEmptyState(
                        icon: Icons.people_outline_rounded,
                        title: l10n.ownerNoCustomersFound,
                      );
                    }
                    return ListView.separated(
                      itemCount: customers.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (_, index) {
                        final customer = customers[index];
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(customer.displayName),
                          subtitle: Text(
                            '${OwnerFormat.phone(customer.phone)} · ${OwnerFormat.coins(customer.balance)}',
                          ),
                          onTap: () => Navigator.of(context).pop(customer),
                        );
                      },
                    );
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

class _KeyValue extends StatelessWidget {
  const _KeyValue({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}
