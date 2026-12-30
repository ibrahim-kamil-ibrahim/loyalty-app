import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../data/income_expense_api.dart';
import '../domain/income_expense_models.dart';
import '../domain/owner_models.dart' show Paged;
import 'widgets/owner_widgets.dart';

String _addisMonth(DateTime utc) {
  final d = utc.toUtc().add(const Duration(hours: 3));
  return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}';
}

String _addisDate(DateTime utc) {
  final d = utc.toUtc().add(const Duration(hours: 3));
  return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

String _shiftMonth(String month, int delta) {
  final parts = month.split('-').map(int.parse).toList();
  final d = DateTime.utc(parts[0], parts[1] + delta, 1);
  return '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}';
}

class OwnerIncomeExpenseScreen extends ConsumerStatefulWidget {
  const OwnerIncomeExpenseScreen({super.key});

  @override
  ConsumerState<OwnerIncomeExpenseScreen> createState() => _OwnerIncomeExpenseScreenState();
}

class _OwnerIncomeExpenseScreenState extends ConsumerState<OwnerIncomeExpenseScreen> {
  final _searchCtrl = TextEditingController();
  List<IncomeExpenseAccount> _accounts = const [];
  List<IncomeExpenseEntry> _entries = const [];
  IncomeExpenseSummary? _summary;
  String? _selectedId;
  String _month = _addisMonth(DateTime.now().toUtc());
  String? _type;
  String _search = '';
  String? _nextCursor;
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _init();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _init() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final accounts = await ref.read(incomeExpenseApiProvider).accounts();
      if (!mounted) return;
      final selected = accounts.any((a) => a.id == _selectedId)
          ? _selectedId!
          : (accounts.firstOrNull?.id ?? '');
      setState(() {
        _accounts = accounts;
        _selectedId = selected;
      });
      if (selected.isNotEmpty) await _loadData();
      if (mounted) setState(() => _loading = false);
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = AppLocalizations.of(context).ownerIeLoadError;
        });
      }
    }
  }

  Future<void> _loadData() async {
    final id = _selectedId;
    if (id == null || id.isEmpty) return;
    final l10n = AppLocalizations.of(context);
    try {
      final api = ref.read(incomeExpenseApiProvider);
      final results = await Future.wait<dynamic>([
        api.summary(accountId: id, month: _month),
        api.entries(
          accountId: id,
          month: _month,
          type: _type,
          search: _search.isEmpty ? null : _search,
          limit: 50,
        ),
      ]);
      if (!mounted) return;
      final page = results[1] as Paged<IncomeExpenseEntry>;
      setState(() {
        _summary = results[0] as IncomeExpenseSummary;
        _entries = page.data;
        _nextCursor = page.nextCursor;
        _error = null;
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = l10n.ownerIeLoadError;
          _loading = false;
        });
      }
    }
  }

  Future<void> _loadMore() async {
    final id = _selectedId;
    final cursor = _nextCursor;
    if (id == null || cursor == null || _loadingMore) return;
    setState(() => _loadingMore = true);
    try {
      final page = await ref.read(incomeExpenseApiProvider).entries(
            accountId: id,
            month: _month,
            type: _type,
            search: _search.isEmpty ? null : _search,
            cursor: cursor,
            limit: 50,
          );
      if (!mounted) return;
      setState(() {
        _entries = [..._entries, ...page.data];
        _nextCursor = page.nextCursor;
      });
    } catch (_) {
      if (mounted) {
        setState(() => _error = AppLocalizations.of(context).ownerIeLoadError);
      }
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  Future<void> _openEntrySheet({IncomeExpenseEntry? entry}) async {
    final id = _selectedId;
    if (id == null) return;
    final result = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _EntrySheet(accountId: id, entry: entry),
    );
    if (result == null || !mounted) return;
    final l10n = AppLocalizations.of(context);
    try {
      final api = ref.read(incomeExpenseApiProvider);
      if (entry == null) {
        await api.createEntry(result);
      } else {
        await api.updateEntry(entry.id, result);
      }
      await _loadData();
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.ownerIeSaveError, error: true);
    }
  }

  Future<void> _deleteEntry(IncomeExpenseEntry entry) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.ownerIeDeleteTitle),
        content: Text(l10n.ownerIeDeleteBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(l10n.ownerIeDeleteConfirm),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      await ref.read(incomeExpenseApiProvider).deleteEntry(entry.id);
      await _loadData();
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.ownerIeDeleteError, error: true);
    }
  }

  Future<void> _showHistory(IncomeExpenseEntry entry) async {
    final l10n = AppLocalizations.of(context);
    final future = ref.read(incomeExpenseApiProvider).history(entry.id);
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.ownerIeHistoryTitle),
        content: SizedBox(
          width: double.maxFinite,
          child: FutureBuilder<List<IncomeExpenseHistoryItem>>(
            future: future,
            builder: (context, snapshot) {
              if (snapshot.connectionState != ConnectionState.done) {
                return const Padding(
                  padding: EdgeInsets.all(24),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              if (snapshot.hasError) {
                return Text(l10n.ownerIeLoadError);
              }
              final rows = snapshot.data ?? const [];
              return ListView.separated(
                shrinkWrap: true,
                itemCount: rows.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (_, index) {
                  final row = rows[index];
                  return Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      border: Border.all(color: Theme.of(context).colorScheme.outline),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(row.action, style: const TextStyle(fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text(
                          row.snapshot.toString(),
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        const SizedBox(height: 4),
                        Text(
                          OwnerFormat.dateTime(DateTime.tryParse(row.createdAt)),
                          style: Theme.of(context).textTheme.labelSmall,
                        ),
                      ],
                    ),
                  );
                },
              );
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text(l10n.commonClose),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final summary = _summary;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerIncomeExpenseTitle)),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _selectedId == null ? null : () => _openEntrySheet(),
        icon: const Icon(Icons.add_rounded),
        label: Text(l10n.ownerIeAdd),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadData,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 96),
                children: [
                  Text(
                    l10n.ownerIeSubtitle,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    l10n.ownerIeManualOnly,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (_accounts.isNotEmpty)
                    DropdownButtonFormField<String>(
                      initialValue: _selectedId,
                      decoration: InputDecoration(labelText: l10n.ownerIeAccount),
                      items: [
                        for (final account in _accounts)
                          DropdownMenuItem(
                            value: account.id,
                            child: Text(
                              account.isPersonal ? l10n.ownerIePersonal : account.name,
                            ),
                          ),
                      ],
                      onChanged: (value) {
                        if (value == null) return;
                        setState(() {
                          _selectedId = value;
                          _loading = true;
                        });
                        _loadData();
                      },
                    ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      IconButton(
                        onPressed: () {
                          setState(() {
                            _month = _shiftMonth(_month, -1);
                            _loading = true;
                          });
                          _loadData();
                        },
                        icon: const Icon(Icons.chevron_left_rounded),
                      ),
                      Expanded(
                        child: Center(
                          child: Text(
                            '${l10n.ownerIeMonth}: $_month',
                            style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                      ),
                      IconButton(
                        onPressed: () {
                          setState(() {
                            _month = _shiftMonth(_month, 1);
                            _loading = true;
                          });
                          _loadData();
                        },
                        icon: const Icon(Icons.chevron_right_rounded),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      for (final option in [
                        (null, l10n.ownerIeAll),
                        ('INCOME', l10n.ownerIeIncome),
                        ('EXPENSE', l10n.ownerIeExpense),
                      ])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(option.$2),
                            selected: _type == option.$1,
                            onSelected: (_) {
                              setState(() {
                                _type = option.$1;
                                _loading = true;
                              });
                              _loadData();
                            },
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _searchCtrl,
                    textInputAction: TextInputAction.search,
                    decoration: InputDecoration(
                      prefixIcon: const Icon(Icons.search_rounded),
                      hintText: l10n.ownerIeSearchHint,
                    ),
                    onSubmitted: (value) {
                      setState(() {
                        _search = value.trim();
                        _loading = true;
                      });
                      _loadData();
                    },
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
                  ],
                  const SizedBox(height: 12),
                  if (summary != null) ...[
                    Row(
                      children: [
                        Expanded(
                          child: _SummaryTile(
                            label: l10n.ownerIeIncome,
                            value: OwnerFormat.etb(summary.incomeEtb),
                            color: AppPalette.success,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: _SummaryTile(
                            label: l10n.ownerIeExpense,
                            value: OwnerFormat.etb(summary.expenseEtb),
                            color: AppPalette.danger,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: _SummaryTile(
                            label: l10n.ownerIeNet,
                            value: OwnerFormat.etb(summary.netEtb),
                            color: AppPalette.primary,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    OwnerSectionTitle(l10n.ownerIeCategoryBreakdown),
                    if (summary.categories.isEmpty)
                      Text(l10n.ownerIeEmpty, style: theme.textTheme.bodySmall)
                    else
                      for (final cat in summary.categories)
                        OwnerCard(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                          child: Row(
                            children: [
                              Icon(
                                cat.type == 'INCOME'
                                    ? Icons.arrow_downward_rounded
                                    : Icons.arrow_upward_rounded,
                                size: 18,
                                color: cat.type == 'INCOME'
                                    ? AppPalette.success
                                    : AppPalette.danger,
                              ),
                              const SizedBox(width: 8),
                              Expanded(child: Text(cat.category)),
                              Text('${cat.count}×', style: theme.textTheme.labelSmall),
                              const SizedBox(width: 8),
                              Text(
                                OwnerFormat.etb(cat.totalEtb),
                                style: const TextStyle(fontWeight: FontWeight.w700),
                              ),
                            ],
                          ),
                        ),
                    const SizedBox(height: 16),
                  ],
                  OwnerSectionTitle(l10n.ownerIeHistory),
                  if (_entries.isEmpty)
                    OwnerEmptyState(
                      icon: Icons.account_balance_wallet_outlined,
                      title: l10n.ownerIeEmpty,
                    )
                  else
                    for (final entry in _entries) ...[
                      OwnerCard(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                        child: Row(
                          children: [
                            Icon(
                              entry.isIncome
                                  ? Icons.arrow_downward_rounded
                                  : Icons.arrow_upward_rounded,
                              color: entry.isIncome ? AppPalette.success : AppPalette.danger,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    entry.category,
                                    style: const TextStyle(fontWeight: FontWeight.w700),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    '${entry.entryDate}${entry.note == null || entry.note!.isEmpty ? '' : ' · ${entry.note}'}',
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: theme.textTheme.bodySmall,
                                  ),
                                ],
                              ),
                            ),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text(
                                  '${entry.isIncome ? '+' : '-'} ${OwnerFormat.etb(entry.amountEtb)}',
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    color: entry.isIncome ? AppPalette.success : AppPalette.danger,
                                  ),
                                ),
                                Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    IconButton(
                                      visualDensity: VisualDensity.compact,
                                      tooltip: l10n.ownerIeEdit,
                                      onPressed: () => _openEntrySheet(entry: entry),
                                      icon: const Icon(Icons.edit_outlined, size: 18),
                                    ),
                                    IconButton(
                                      visualDensity: VisualDensity.compact,
                                      tooltip: l10n.ownerIeHistory,
                                      onPressed: () => _showHistory(entry),
                                      icon: const Icon(Icons.history_rounded, size: 18),
                                    ),
                                    IconButton(
                                      visualDensity: VisualDensity.compact,
                                      tooltip: l10n.ownerIeDelete,
                                      onPressed: () => _deleteEntry(entry),
                                      icon: const Icon(Icons.delete_outline_rounded, size: 18),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                    ],
                  if (_nextCursor != null)
                    Center(
                      child: TextButton(
                        onPressed: _loadingMore ? null : _loadMore,
                        child: _loadingMore
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Icon(Icons.expand_more_rounded),
                      ),
                    ),
                ],
              ),
            ),
    );
  }
}

class _SummaryTile extends StatelessWidget {
  const _SummaryTile({required this.label, required this.value, required this.color});

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return OwnerCard(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: Theme.of(context).textTheme.labelSmall),
          const SizedBox(height: 4),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontWeight: FontWeight.w800, color: color, fontSize: 13),
          ),
        ],
      ),
    );
  }
}

class _EntrySheet extends StatefulWidget {
  const _EntrySheet({required this.accountId, this.entry});

  final String accountId;
  final IncomeExpenseEntry? entry;

  @override
  State<_EntrySheet> createState() => _EntrySheetState();
}

class _EntrySheetState extends State<_EntrySheet> {
  late String _type;
  late final TextEditingController _amount;
  late final TextEditingController _category;
  late final TextEditingController _note;
  late final TextEditingController _date;
  String? _error;

  @override
  void initState() {
    super.initState();
    final e = widget.entry;
    _type = e?.type ?? 'INCOME';
    _amount = TextEditingController(text: e?.amountEtb ?? '');
    _category = TextEditingController(text: e?.category ?? '');
    _note = TextEditingController(text: e?.note ?? '');
    _date = TextEditingController(text: e?.entryDate ?? _addisDate(DateTime.now().toUtc()));
  }

  @override
  void dispose() {
    _amount.dispose();
    _category.dispose();
    _note.dispose();
    _date.dispose();
    super.dispose();
  }

  void _submit() {
    final l10n = AppLocalizations.of(context);
    final amount = _amount.text.trim();
    final category = _category.text.trim();
    final date = _date.text.trim();
    if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(amount) ||
        amount == '0' ||
        amount == '0.0' ||
        amount == '0.00') {
      setState(() => _error = l10n.ownerIeAmountInvalid);
      return;
    }
    if (category.isEmpty) {
      setState(() => _error = l10n.ownerIeCategoryRequired);
      return;
    }
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(date)) {
      setState(() => _error = l10n.ownerIeDateInvalid);
      return;
    }
    Navigator.of(context).pop({
      'accountId': widget.accountId,
      'type': _type,
      'amountEtb': amount,
      'category': category,
      'note': _note.text.trim().isEmpty ? null : _note.text.trim(),
      'entryDate': date,
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(context).viewInsets.bottom + 20),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.entry == null ? l10n.ownerIeAdd : l10n.ownerIeEdit,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 14),
            DropdownButtonFormField<String>(
              initialValue: _type,
              decoration: InputDecoration(labelText: l10n.ownerIeType),
              items: [
                DropdownMenuItem(value: 'INCOME', child: Text(l10n.ownerIeIncome)),
                DropdownMenuItem(value: 'EXPENSE', child: Text(l10n.ownerIeExpense)),
              ],
              onChanged: (value) => setState(() => _type = value ?? 'INCOME'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _amount,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: InputDecoration(labelText: l10n.ownerIeAmount),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _category,
              maxLength: 80,
              decoration: InputDecoration(labelText: l10n.ownerIeCategory),
            ),
            const SizedBox(height: 4),
            TextField(
              controller: _date,
              decoration: InputDecoration(
                labelText: l10n.ownerIeDate,
                hintText: 'YYYY-MM-DD',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _note,
              maxLength: 500,
              maxLines: 2,
              decoration: InputDecoration(labelText: l10n.ownerIeNote),
            ),
            if (_error != null) ...[
              const SizedBox(height: 6),
              Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(l10n.commonCancel),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton(
                    onPressed: _submit,
                    child: Text(l10n.ownerIeSave),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
