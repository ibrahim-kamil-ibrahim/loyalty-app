import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/services/otp_sms_service.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/utils/phone.dart';
import '../../../core/widgets/brand.dart';
import '../../../core/widgets/premium_auth.dart';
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
  final _passwordFocus = FocusNode();

  bool _usePassword = false;
  bool _otpSent = false;
  bool _obscure = true;
  String? _error;
  bool _busy = false;

  Timer? _resendTimer;
  int _resendSeconds = 0;
  static const _otpSms = OtpSmsService();
  Timer? _otpPollTimer;
  bool _otpSmsActive = false;
  bool _otpPollBusy = false;

  @override
  void dispose() {
    _resendTimer?.cancel();
    _otpPollTimer?.cancel();
    if (_otpSmsActive) {
      _otpSmsActive = false;
      unawaited(_otpSms.setOtpCapture(false));
    }
    _phone.dispose();
    _otp.dispose();
    _password.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<bool> _startOtpSmsCapture() async {
    if (!_otpSms.isSupported) return false;
    var status = await _otpSms.permissionStatus();
    if (status != 'granted') {
      status = await _otpSms.requestPermission();
    }
    if (status != 'granted') return false;
    await _otpSms.clearPendingOtp();
    await _otpSms.setOtpCapture(true);
    _otpSmsActive = true;
    return true;
  }

  void _stopOtpSmsCapture() {
    _otpPollTimer?.cancel();
    _otpPollTimer = null;
    if (_otpSmsActive) {
      _otpSmsActive = false;
      unawaited(_otpSms.setOtpCapture(false));
      unawaited(_otpSms.clearPendingOtp());
    }
  }

  void _listenForOtpSms() {
    _otpPollTimer?.cancel();
    if (!_otpSmsActive) return;
    _otpPollTimer = Timer.periodic(const Duration(milliseconds: 900), (_) async {
      if (!mounted || !_otpSmsActive || _otpPollBusy) return;
      _otpPollBusy = true;
      try {
        final code = await _otpSms.getPendingOtp();
        if (!mounted || !_otpSmsActive) return;
        if (code == null || !RegExp(r'^\d{6}$').hasMatch(code)) return;
        _otpPollTimer?.cancel();
        _otpPollTimer = null;
        _otpSmsActive = false;
        unawaited(_otpSms.setOtpCapture(false));
        unawaited(_otpSms.clearPendingOtp());
        _otp.value = TextEditingValue(
          text: code,
          selection: TextSelection.collapsed(offset: code.length),
        );
        if (!_busy) await _verifyOtp();
      } finally {
        _otpPollBusy = false;
      }
    });
  }

  void _startResendCountdown() {
    _resendTimer?.cancel();
    setState(() => _resendSeconds = 30);
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      setState(() {
        if (_resendSeconds <= 1) {
          _resendSeconds = 0;
          timer.cancel();
        } else {
          _resendSeconds -= 1;
        }
      });
    });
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
    _stopOtpSmsCapture();

    try {
      final captureSms = await _startOtpSmsCapture();
      await ref.read(authControllerProvider.notifier).requestOtp(phone);
      if (mounted) {
        setState(() {
          _otpSent = true;
          _otp.clear();
        });
        _startResendCountdown();
        if (captureSms) _listenForOtpSms();
      }
    } on ApiException catch (error) {
      _stopOtpSmsCapture();
      if (mounted) {
        setState(() {
          _error = error.isNetworkError
              ? '${l10n.errorNetwork}\n(${error.code}: ${error.message})'
              : error.message;
        });
      }
    } catch (_) {
      _stopOtpSmsCapture();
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
      final session = await ref
          .read(authControllerProvider.notifier)
          .verifyOtp(
            phone: phone,
            code: code,
            acceptedTerms: true,
            language: language,
          );
      _stopOtpSmsCapture();
      if (mounted && session.claimedExistingCoins > 0) {
        final messenger = ScaffoldMessenger.maybeOf(context);
        final lang = Localizations.localeOf(context).languageCode;
        final msg = lang == 'om'
            ? 'Baga nagaan dhufte! Duraanuu koo\'inii ${session.claimedExistingCoins} qabda.'
            : lang == 'am'
            ? 'እንኳን ደህና መጡ! ቀድሞውኑ ${session.claimedExistingCoins} ኮይን አለዎት።'
            : 'Welcome! You already have ${session.claimedExistingCoins} coins waiting in your wallet.';
        messenger?.showSnackBar(
          SnackBar(
            content: Text(msg),
            duration: const Duration(seconds: 6),
          ),
        );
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
      await ref
          .read(authControllerProvider.notifier)
          .login(phone, _password.text);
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
    final inOtp = _otpSent && !_usePassword;

    return Scaffold(
      backgroundColor: authScaffoldBackground(context),
      body: PremiumAuthBackground(
        child: SafeArea(
          child: SingleChildScrollView(
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const BrandMark(size: 48),
                    _LanguagePill(
                      onTap: () async {
                        await ref
                            .read(localeControllerProvider.notifier)
                            .setLocale(
                              Localizations.localeOf(context).languageCode ==
                                      'en'
                                  ? const Locale('am')
                                  : Localizations.localeOf(context)
                                            .languageCode ==
                                        'am'
                                  ? const Locale('om')
                                  : const Locale('en'),
                            );
                      },
                      label: l10n.languageLabel,
                    ),
                  ],
                ),
                const SizedBox(height: 36),
                if (inOtp) ...[
                  Center(
                    child: Container(
                      width: 112,
                      height: 112,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: theme.colorScheme.surface,
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: AppPalette.accent.withValues(alpha: 0.7),
                          width: 1.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: AppPalette.accent.withValues(alpha: 0.28),
                            blurRadius: 26,
                            offset: const Offset(0, 10),
                          ),
                        ],
                      ),
                      child: const BrandMark(size: 76),
                    ),
                  ),
                  const SizedBox(height: 24),
                ],
                Text(
                  inOtp ? l10n.otpCodeLabel : l10n.loginTitle,
                  textAlign: inOtp ? TextAlign.center : TextAlign.start,
                  style: theme.textTheme.headlineMedium?.copyWith(
                    color: theme.colorScheme.onSurface,
                    fontWeight: FontWeight.w800,
                    height: 1.12,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  inOtp
                      ? l10n.otpLoginSubtitle
                      : _usePassword
                      ? l10n.loginSubtitle
                      : l10n.otpLoginSubtitle,
                  textAlign: inOtp ? TextAlign.center : TextAlign.start,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 28),
                _FormCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (!inOtp) ...[
                        _FieldLabel(text: l10n.phoneLabel),
                        const SizedBox(height: 8),
                        TextField(
                          controller: _phone,
                          enabled: !_busy && (!_otpSent || _usePassword),
                          autofocus: true,
                          keyboardType: TextInputType.phone,
                          textInputAction: _usePassword
                              ? TextInputAction.next
                              : TextInputAction.done,
                          autocorrect: false,
                          enableSuggestions: false,
                          onSubmitted: (_) {
                            if (_usePassword) {
                              // Computer-form behaviour: Enter advances to the
                              // password field. Explicit focus is used because
                              // the engine may deliver Enter as `done`, which
                              // clears focus before this callback runs.
                              _passwordFocus.requestFocus();
                            } else if (!_otpSent) {
                              _requestOtp();
                            }
                          },
                          decoration: InputDecoration(
                            hintText: l10n.phonePlaceholder,
                            prefixIcon: const Icon(Icons.phone_iphone_rounded),
                          ),
                        ),
                      ],
                      if (inOtp) ...[
                        _PhoneChip(phone: _phone.text.trim()),
                        const SizedBox(height: 18),
                        TextField(
                          controller: _otp,
                          autofocus: true,
                          autocorrect: false,
                          enableSuggestions: false,
                          keyboardType: TextInputType.number,
                          maxLength: 6,
                          inputFormatters: [
                            FilteringTextInputFormatter.digitsOnly,
                          ],
                          textInputAction: TextInputAction.done,
                          onSubmitted: (_) => _verifyOtp(),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.headlineSmall?.copyWith(
                            fontWeight: FontWeight.w800,
                            letterSpacing: 8,
                          ),
                          decoration: InputDecoration(
                            counterText: '',
                            hintText: l10n.otpCodeHint,
                            prefixIcon: const Icon(Icons.sms_outlined),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            _resendSeconds > 0
                                ? Text(
                                    l10n.otpResendIn(_resendSeconds),
                                    style: theme.textTheme.labelSmall?.copyWith(
                                      color: theme.colorScheme.onSurface
                                          .withValues(alpha: 0.5),
                                    ),
                                  )
                                : TextButton(
                                    onPressed: _busy ? null : _requestOtp,
                                    child: Text(l10n.otpResend),
                                  ),
                            TextButton(
                              onPressed: _busy
                                  ? null
                                  : () {
                                      _stopOtpSmsCapture();
                                      setState(() {
                                        _otpSent = false;
                                        _error = null;
                                      });
                                    },
                              child: Text(l10n.otpChangePhone),
                            ),
                          ],
                        ),
                      ],
                      if (_usePassword) ...[
                        if (inOtp)
                          const SizedBox(height: 0)
                        else
                          const SizedBox(height: 18),
                        _FieldLabel(text: l10n.passwordLabel),
                        const SizedBox(height: 8),
                        TextField(
                          controller: _password,
                          focusNode: _passwordFocus,
                          obscureText: _obscure,
                          autocorrect: false,
                          enableSuggestions: false,
                          textInputAction: TextInputAction.done,
                          onSubmitted: (_) => _submitPassword(),
                          decoration: InputDecoration(
                            prefixIcon: const Icon(Icons.lock_outline_rounded),
                            suffixIcon: IconButton(
                              onPressed: () =>
                                  setState(() => _obscure = !_obscure),
                              icon: Icon(
                                _obscure
                                    ? Icons.visibility_rounded
                                    : Icons.visibility_off_rounded,
                              ),
                            ),
                          ),
                        ),
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 10,
                          ),
                          decoration: BoxDecoration(
                            color: theme.colorScheme.error.withValues(
                              alpha: 0.08,
                            ),
                            borderRadius: BorderRadius.circular(AppRadius.sm),
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(
                                Icons.error_outline_rounded,
                                size: 18,
                                color: theme.colorScheme.error,
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _error!,
                                  style: theme.textTheme.bodySmall?.copyWith(
                                    color: theme.colorScheme.error,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      const SizedBox(height: 22),
                      GradientCta(
                        label: _usePassword
                            ? l10n.loginButton
                            : _otpSent
                            ? l10n.otpVerifyButton
                            : l10n.otpSendButton,
                        icon: _usePassword
                            ? Icons.login_rounded
                            : _otpSent
                            ? Icons.verified_rounded
                            : Icons.send_rounded,
                        busy: _busy,
                        onPressed: _busy
                            ? null
                            : _usePassword
                            ? _submitPassword
                            : _otpSent
                            ? _verifyOtp
                            : _requestOtp,
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                OutlinedButton.icon(
                  key: const Key('owner-login-link'),
                  onPressed: _busy ? null : () => context.go('/owner/login'),
                  icon: const Icon(Icons.storefront_outlined, size: 18),
                  label: Text(l10n.ownerLoginTitle),
                ),
                const SizedBox(height: 4),
                Center(
                  child: TextButton(
                    onPressed: _busy
                        ? null
                        : () {
                            _stopOtpSmsCapture();
                            setState(() {
                              _usePassword = !_usePassword;
                              _otpSent = false;
                              _error = null;
                            });
                          },
                    child: Text(
                      _usePassword ? l10n.loginUseOtp : l10n.loginUsePassword,
                    ),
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

class _FormCard extends StatelessWidget {
  const _FormCard({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(AppSpace.xl),
      decoration: BoxDecoration(
        color: theme.colorScheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        border: Border.all(
          color: theme.colorScheme.outline.withValues(alpha: 0.5),
        ),
        boxShadow: [
          BoxShadow(
            color: theme.colorScheme.shadow.withValues(
              alpha: theme.brightness == Brightness.dark ? 0.4 : 0.07,
            ),
            blurRadius: 28,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: child,
    );
  }
}

class _FieldLabel extends StatelessWidget {
  const _FieldLabel({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Text(
      text,
      style: theme.textTheme.labelLarge?.copyWith(
        color: theme.colorScheme.onSurface,
        fontWeight: FontWeight.w700,
      ),
    );
  }
}

class _PhoneChip extends StatelessWidget {
  const _PhoneChip({required this.phone});

  final String phone;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: AppPalette.lavender.withValues(
            alpha: theme.brightness == Brightness.dark ? 0.12 : 1,
          ),
          borderRadius: BorderRadius.circular(AppRadius.pill),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.phone_rounded,
              size: 15,
              color: theme.colorScheme.primary,
            ),
            const SizedBox(width: 6),
            Text(
              phone,
              style: theme.textTheme.labelMedium?.copyWith(
                color: theme.colorScheme.onSurface,
              ),
            ),
          ],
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
    final theme = Theme.of(context);
    return TextButton.icon(
      onPressed: onTap,
      icon: const Icon(Icons.language_rounded, size: 18),
      label: Text(label),
      style: TextButton.styleFrom(
        foregroundColor: theme.colorScheme.primary,
        backgroundColor: theme.colorScheme.surface.withValues(alpha: 0.7),
        shape: StadiumBorder(
          side: BorderSide(
            color: theme.colorScheme.outline.withValues(alpha: 0.6),
          ),
        ),
      ),
    );
  }
}
