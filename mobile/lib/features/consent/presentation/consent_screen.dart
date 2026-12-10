import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/consent_controller.dart';

/// Onboarding consent: both boxes must be accepted before signing in.
class ConsentScreen extends ConsumerStatefulWidget {
  const ConsentScreen({super.key});

  @override
  ConsumerState<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends ConsumerState<ConsentScreen> {
  bool _terms = false;
  bool _privacy = false;

  bool get _accepted => _terms && _privacy;

  Future<void> _continue() async {
    if (!_accepted) return;
    await ref.read(consentControllerProvider.notifier).accept();
    if (mounted) context.go('/login');
  }

  void _openPolicy(String doc) => context.push('/policy/$doc');

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: WarmBackground(
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const BrandMark(size: 56),
                const Spacer(),
                Text(
                  l10n.consentTitle,
                  style: theme.textTheme.headlineMedium?.copyWith(
                    color: AppColors.navy,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  l10n.consentSubtitle,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.65),
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 26),
                _ConsentRow(
                  checked: _terms,
                  label: l10n.consentTerms,
                  onChanged: (value) => setState(() => _terms = value),
                  onOpen: () => _openPolicy('terms'),
                  openLabel: l10n.policyTermsTitle,
                ),
                const SizedBox(height: 10),
                _ConsentRow(
                  checked: _privacy,
                  label: l10n.consentPrivacy,
                  onChanged: (value) => setState(() => _privacy = value),
                  onOpen: () => _openPolicy('privacy'),
                  openLabel: l10n.policyPrivacyTitle,
                ),
                const SizedBox(height: 6),
                TextButton(
                  onPressed: () => _openPolicy('coin'),
                  child: Text(l10n.policyCoinTitle),
                ),
                const Spacer(),
                FilledButton(
                  onPressed: _accepted ? _continue : null,
                  child: Text(l10n.consentContinue),
                ),
                const SizedBox(height: 8),
                Text(
                  l10n.consentRequired,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.45),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ConsentRow extends StatelessWidget {
  const _ConsentRow({
    required this.checked,
    required this.label,
    required this.onChanged,
    required this.onOpen,
    required this.openLabel,
  });

  final bool checked;
  final String label;
  final ValueChanged<bool> onChanged;
  final VoidCallback onOpen;
  final String openLabel;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () => onChanged(!checked),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppColors.navy.withValues(alpha: 0.1)),
        ),
        child: Row(
          children: [
            Checkbox(
              value: checked,
              onChanged: (value) => onChanged(value ?? false),
              activeColor: AppColors.navy,
            ),
            Expanded(
              child: Text(
                label,
                style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
              ),
            ),
            TextButton(onPressed: onOpen, child: Text(openLabel, maxLines: 1, overflow: TextOverflow.ellipsis)),
          ],
        ),
      ),
    );
  }
}
