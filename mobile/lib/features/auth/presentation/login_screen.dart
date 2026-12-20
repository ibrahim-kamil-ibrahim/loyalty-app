import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/phone.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/auth_controller.dart';
import '../application/locale_controller.dart';

/// Phone-first sign-in & signup:
/// - Default: Phone -> 6-digit SMS OTP -> Client shell directly (no name step).
/// - Toggle: Phone + password sign-in (used by Staff or password accounts).
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phone = TextEditingController();
  final _otp = TextEditingController();
  final _password = TextEditingController();

  bool _usePassword = false;
  bool _otpSent = false;
  bool _obscure = true;
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _phone.dispose();
    _otp.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _requestOtp() async {
    final l10n = AppLocalizations.of(context);
    final phone = normalizePhone(_phone.text);
    if (!ethiopianPhonePattern.hasMatch(phone)) {
      setState(() => _error = l10n.phoneInvalid);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await ref.read(authControllerProvider.notifier).requestOtp(phone);
      if (mounted) {
        setState(() {
          _otpSent = true;
          _otp.clear();
        });
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _error = error.isNetworkError
              ? '${l10n.errorNetwork}\n(${error.code}: ${error.message})'
              : error.message;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verifyOtp() async {
    final l10n = AppLocalizations.of(context);
    final phone = normalizePhone(_phone.text);
    final code = _otp.text.trim();
    if (!ethiopianPhonePattern.hasMatch(phone)) {
      setState(() => _error = l10n.phoneInvalid);
      return;
    }
    if (code.length != 6) {
      setState(() => _error = l10n.otpCodeInvalid);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    final language = Localizations.localeOf(context).languageCode.toUpperCase();

    try {
      await ref.read(authControllerProvider.notifier).verifyOtp(
            phone: phone,
            code: code,
            acceptedTerms: true,
            language: language,
          );
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _error = error.isNetworkError
              ? '${l10n.errorNetwork}\n(${error.code}: ${error.message})'
              : error.message;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submitPassword() async {
    final phone = normalizePhone(_phone.text);
    final l10n = AppLocalizations.of(context);

    if (!ethiopianPhonePattern.hasMatch(phone)) {
      setState(() => _error = l10n.phoneInvalid);
      return;
    }
    if (_password.text.length < 6) {
      setState(() => _error = l10n.passwordInvalid);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await ref.read(authControllerProvider.notifier).login(phone, _password.text);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _error = error.isNetworkError
              ? '${l10n.errorNetwork}\n(${error.code}: ${error.message})'
              : error.statusCode == 401 || error.statusCode == 403
                  ? l10n.loginInvalid
                  : error.message;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: WarmBackground(
        child: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const BrandMark(size: 52),
                    _LanguagePill(
                      onTap: () async {
                        await ref.read(localeControllerProvider.notifier).setLocale(
                              Localizations.localeOf(context).languageCode == 'en'
                                  ? const Locale('am')
                                  : Localizations.localeOf(context).languageCode == 'am'
                                      ? const Locale('om')
                                      : const Locale('en'),
                            );
                      },
                      label: l10n.languageLabel,
                    ),
                  ],
                ),
                const SizedBox(height: 44),
                Text(
                  l10n.loginTitle,
                  style: theme.textTheme.headlineMedium?.copyWith(
                    color: AppColors.navy,
                    fontWeight: FontWeight.w800,
                    height: 1.1,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  _usePassword ? l10n.loginSubtitle : l10n.otpLoginSubtitle,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.65),
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 32),
                Text(
                  l10n.phoneLabel,
                  style: theme.textTheme.labelLarge?.copyWith(
                    color: AppColors.navy,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _phone,
                  enabled: !_busy && (!_otpSent || _usePassword),
                  keyboardType: TextInputType.phone,
                  textInputAction: _usePassword ? TextInputAction.next : TextInputAction.done,
                  onSubmitted: (_) {
                    if (!_usePassword && !_otpSent) _requestOtp();
                  },
                  decoration: InputDecoration(
                    hintText: l10n.phonePlaceholder,
                    prefixIcon: const Icon(Icons.phone_iphone_rounded),
                  ),
                ),
                if (!_usePassword && _otpSent) ...[
                  const SizedBox(height: 18),
                  Text(
                    l10n.otpCodeLabel,
                    style: theme.textTheme.labelLarge?.copyWith(
                      color: AppColors.navy,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _otp,
                    autofocus: true,
                    keyboardType: TextInputType.number,
                    maxLength: 6,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _verifyOtp(),
                    decoration: InputDecoration(
                      counterText: '',
                      hintText: l10n.otpCodeHint,
                      prefixIcon: const Icon(Icons.sms_outlined),
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: _busy
                          ? null
                          : () => setState(() {
                                _otpSent = false;
                                _error = null;
                              }),
                      child: Text(l10n.otpChangePhone),
                    ),
                  ),
                ],
                if (_usePassword) ...[
                  const SizedBox(height: 18),
                  Text(
                    l10n.passwordLabel,
                    style: theme.textTheme.labelLarge?.copyWith(
                      color: AppColors.navy,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _password,
                    obscureText: _obscure,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _submitPassword(),
                    decoration: InputDecoration(
                      prefixIcon: const Icon(Icons.lock_outline_rounded),
                      suffixIcon: IconButton(
                        onPressed: () => setState(() => _obscure = !_obscure),
                        icon: Icon(
                          _obscure ? Icons.visibility_rounded : Icons.visibility_off_rounded,
                        ),
                      ),
                    ),
                  ),
                ],
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _error!,
                    style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.error),
                  ),
                ],
                const SizedBox(height: 22),
                FilledButton(
                  onPressed: _busy
                      ? null
                      : _usePassword
                          ? _submitPassword
                          : _otpSent
                              ? _verifyOtp
                              : _requestOtp,
                  child: _busy
                      ? const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                        )
                      : Text(
                          _usePassword
                              ? l10n.loginButton
                              : _otpSent
                                  ? l10n.otpVerifyButton
                                  : l10n.otpSendButton,
                        ),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                            _usePassword = !_usePassword;
                            _otpSent = false;
                            _error = null;
                          }),
                  child: Text(_usePassword ? l10n.loginUseOtp : l10n.loginUsePassword),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _LanguagePill extends StatelessWidget {
  const _LanguagePill({required this.onTap, required this.label});

  final VoidCallback onTap;
  final String label;

  @override
  Widget build(BuildContext context) {
    return TextButton.icon(
      onPressed: onTap,
      icon: const Icon(Icons.language_rounded, size: 18),
      label: Text(label),
      style: TextButton.styleFrom(
        foregroundColor: AppColors.navy,
        backgroundColor: Colors.white.withValues(alpha: 0.7),
        shape: StadiumBorder(side: BorderSide(color: AppColors.navy.withValues(alpha: 0.12))),
      ),
    );
  }
}
