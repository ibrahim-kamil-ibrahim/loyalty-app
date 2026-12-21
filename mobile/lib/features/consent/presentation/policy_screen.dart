import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../l10n/generated/app_localizations.dart';

/// In-app placeholder policy pages linked from the consent screen.
class PolicyScreen extends StatelessWidget {
  const PolicyScreen({super.key, required this.doc});

  /// terms | privacy | coin
  final String doc;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    final (title, body) = switch (doc) {
      'privacy' => (l10n.policyPrivacyTitle, l10n.policyPrivacyBody),
      'coin' => (l10n.policyCoinTitle, l10n.policyCoinBody),
      _ => (l10n.policyTermsTitle, l10n.policyTermsBody),
    };

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        top: false,
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            Text(
              l10n.policyUpdated,
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              body,
              style: theme.textTheme.bodyLarge?.copyWith(height: 1.55),
            ),
            const SizedBox(height: 28),
            OutlinedButton(
              onPressed: () => context.pop(),
              child: Text(l10n.policyBack),
            ),
          ],
        ),
      ),
    );
  }
}
