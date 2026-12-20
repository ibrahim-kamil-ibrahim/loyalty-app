import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/phone.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/auth_controller.dart';

/// Self-service client sign-up (`POST /auth/register`).
///
/// On success the new account is signed in immediately, so the router takes
/// the user straight to the client shell.
class SignupScreen extends ConsumerStatefulWidget {
  const SignupScreen({super.key});

  @override
  ConsumerState<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends ConsumerState<SignupScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _obscure = true;
  bool _terms = false;
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    final name = _name.text.trim();
    final phone = normalizePhone(_phone.text);
    final email = _email.text.trim();
    final password = _password.text;

    if (name.length < 2) {
      setState(() => _error = l10n.fullNameInvalid);
      return;
    }
    if (!ethiopianPhonePattern.hasMatch(phone)) {
      setState(() => _error = l10n.phoneInvalid);
      return;
    }
    // Email is optional; only validate it when the field is not blank.
    if (email.isNotEmpty && !_emailPattern.hasMatch(email)) {
      setState(() => _error = l10n.signupEmailInvalid);
      return;
    }
    if (!_sixDigits.hasMatch(password)) {
      setState(() => _error = l10n.passwordSixDigits);
      return;
    }
    if (password != _confirm.text) {
      setState(() => _error = l10n.passwordsMismatch);
      return;
    }
    if (!_terms) {
      setState(() => _error = l10n.signupRequiredTerms);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    final language = Localizations.localeOf(context).languageCode.toUpperCase();

    try {
      await ref.read(authControllerProvider.notifier).register(
            fullName: name,
            phone: phone,
            password: password,
            language: language,
            // Blank stays null so the field is genuinely optional.
            email: email.isEmpty ? null : email,
          );
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.code == 'PHONE_ALREADY_REGISTERED'
            ? l10n.signupPhoneExists
            : error.isNetworkError
                ? '${l10n.errorNetwork}\n(${error.code}: ${error.message})'
                : error.message;
      });
      return;
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
      return;
    } finally {
      if (mounted) setState(() => _busy = false);
    }

    // The account exists: sign in with the password just chosen. The router
    // redirects to the client shell when the session lands.
    try {
      await ref.read(authControllerProvider.notifier).login(phone, password);
    } catch (_) {
      if (mounted) setState(() => _error = l10n.signupCreated);
    }
  }

  void _openPolicy(String doc) => context.push('/policy/$doc');

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(),
      body: WarmBackground(
        child: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const BrandMark(size: 52),
                const SizedBox(height: 28),
                Text(
                  l10n.signupTitle,
                  style: theme.textTheme.headlineMedium?.copyWith(
                    color: AppColors.navy,
                    fontWeight: FontWeight.w800,
                    height: 1.1,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  l10n.signupSubtitle,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.65),
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 24),
                _Label(text: l10n.fullNameLabel),
                const SizedBox(height: 8),
                TextField(
                  controller: _name,
                  textCapitalization: TextCapitalization.words,
                  textInputAction: TextInputAction.next,
                  decoration: const InputDecoration(
                    prefixIcon: Icon(Icons.person_outline_rounded),
                  ),
                ),
                const SizedBox(height: 18),
                _Label(text: l10n.phoneLabel),
                const SizedBox(height: 8),
                TextField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  textInputAction: TextInputAction.next,
                  decoration: InputDecoration(
                    hintText: l10n.phonePlaceholder,
                    prefixIcon: const Icon(Icons.phone_iphone_rounded),
                  ),
                ),
                const SizedBox(height: 18),
                _Label(text: l10n.signupEmailLabel),
                const SizedBox(height: 8),
                TextField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.email],
                  decoration: const InputDecoration(
                    prefixIcon: Icon(Icons.mail_outline_rounded),
                  ),
                ),
                const SizedBox(height: 18),
                _Label(text: l10n.passwordLabel),
                const SizedBox(height: 8),
                TextField(
                  controller: _password,
                  obscureText: _obscure,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  textInputAction: TextInputAction.next,
                  decoration: InputDecoration(
                    counterText: '',
                    prefixIcon: const Icon(Icons.lock_outline_rounded),
                    suffixIcon: IconButton(
                      onPressed: () => setState(() => _obscure = !_obscure),
                      icon: Icon(
                        _obscure ? Icons.visibility_rounded : Icons.visibility_off_rounded,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 18),
                _Label(text: l10n.confirmPasswordLabel),
                const SizedBox(height: 8),
                TextField(
                  controller: _confirm,
                  obscureText: _obscure,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  textInputAction: TextInputAction.done,
                  onSubmitted: (_) => _submit(),
                  decoration: const InputDecoration(
                    counterText: '',
                    prefixIcon: Icon(Icons.lock_reset_rounded),
                  ),
                ),
                const SizedBox(height: 18),
                InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: () => setState(() => _terms = !_terms),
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
                          value: _terms,
                          onChanged: (value) => setState(() => _terms = value ?? false),
                          activeColor: AppColors.navy,
                        ),
                        Expanded(
                          child: Text(
                            l10n.signupTerms,
                            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                Wrap(
                  spacing: 4,
                  children: [
                    TextButton(
                      onPressed: () => _openPolicy('terms'),
                      child: Text(l10n.policyTermsTitle),
                    ),
                    TextButton(
                      onPressed: () => _openPolicy('privacy'),
                      child: Text(l10n.policyPrivacyTitle),
                    ),
                    TextButton(
                      onPressed: () => _openPolicy('coin'),
                      child: Text(l10n.policyCoinTitle),
                    ),
                  ],
                ),
                if (_error != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    _error!,
                    style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.error),
                  ),
                ],
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy
                      ? const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                        )
                      : Text(l10n.signupCreate),
                ),
                const SizedBox(height: 4),
                TextButton(
                  onPressed: () => context.go('/login'),
                  child: Text(l10n.signupHaveAccount),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Text(
      text,
      style: Theme.of(context).textTheme.labelLarge?.copyWith(
            color: AppColors.navy,
            fontWeight: FontWeight.w700,
          ),
    );
  }
}

final _sixDigits = RegExp(r'^\d{6}$');
final _emailPattern = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$');
