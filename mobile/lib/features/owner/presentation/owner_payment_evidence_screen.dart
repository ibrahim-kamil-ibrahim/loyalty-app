import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/widgets/async_view.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../data/owner_api.dart';
import '../domain/payment_models.dart';
import 'owner_payment_inbox_screen.dart' show PaymentCard;
import 'payment_scan_labels.dart';
import 'widgets/owner_widgets.dart';

/// Owner/admin evidence review list. Evidence remains optional and read-only
/// here; opening a payment exposes upload/OCR review actions.
class OwnerPaymentEvidenceScreen extends ConsumerStatefulWidget {
  const OwnerPaymentEvidenceScreen({super.key});

  @override
  ConsumerState<OwnerPaymentEvidenceScreen> createState() => _OwnerPaymentEvidenceScreenState();
}

class _OwnerPaymentEvidenceScreenState extends ConsumerState<OwnerPaymentEvidenceScreen> {
  String? _providerId;
  String? _evidenceStatus;
  List<PaymentItem> _items = const [];
  bool _loading = true;
  Object? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) {
      setState(() {
        _items = const [];
        _loading = false;
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = await ref.read(ownerApiProvider).payments(
            businessId,
            providerId: _providerId,
            evidenceStatus: _evidenceStatus,
            hasEvidence: _evidenceStatus == null ? true : null,
            limit: 50,
          );
      if (!mounted) return;
      setState(() {
        _items = page.data;
        _loading = false;
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    ref.listen<int>(ownerPaymentsRefreshProvider, (_, _) => _load());
    final providers = <(String?, String)>[
      (null, l10n.ownerAll),
      ('ebirr', 'EBirr'),
      ('coopay', 'COOPay'),
      ('telebirr', 'Telebirr'),
    ];
    final statuses = <String?>[
      null,
      'PENDING',
      'MATCHED',
      'MISMATCHED',
      'MANUAL_REVIEW',
      'OCR_FAILED',
    ];
    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerPaymentEvidence)),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
            child: Text(
              l10n.ownerPaymentEvidenceHint,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.6),
                  ),
            ),
          ),
          SizedBox(
            height: 46,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
              itemCount: providers.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, index) {
                final entry = providers[index];
                return ChoiceChip(
                  label: Text(entry.$2),
                  selected: _providerId == entry.$1,
                  onSelected: (_) {
                    setState(() => _providerId = entry.$1);
                    _load();
                  },
                );
              },
            ),
          ),
          SizedBox(
            height: 46,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
              itemCount: statuses.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, index) {
                final status = statuses[index];
                return ChoiceChip(
                  label: Text(
                    status == null ? l10n.ownerAll : evidenceStatusLabel(l10n, status),
                  ),
                  selected: _evidenceStatus == status,
                  onSelected: (_) {
                    setState(() => _evidenceStatus = status);
                    _load();
                  },
                );
              },
            ),
          ),
          const SizedBox(height: 6),
          Expanded(
            child: _loading
                ? const Padding(
                    padding: EdgeInsets.symmetric(vertical: 24),
                    child: LinearProgressIndicator(),
                  )
                : _error != null
                    ? ErrorView(
                        message: messageForError(context, _error!),
                        onRetry: _load,
                      )
                    : _items.isEmpty
                        ? OwnerEmptyState(
                            icon: Icons.photo_library_outlined,
                            title: l10n.ownerPaymentEvidenceEmpty,
                          )
                        : RefreshIndicator(
                            onRefresh: _load,
                            child: ListView.separated(
                              padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
                              itemCount: _items.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 10),
                              itemBuilder: (_, index) => PaymentCard(item: _items[index]),
                            ),
                          ),
          ),
        ],
      ),
    );
  }
}
