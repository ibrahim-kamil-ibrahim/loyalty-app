import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/idempotency.dart';
import '../../../core/utils/phone.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/staff_controllers.dart';
import '../data/staff_repository.dart';
import '../domain/staff_models.dart';
import 'staff_widgets.dart';

/// Redeem-by-phone flow for customers who do not have the app installed.
///
/// 1. Enter customer phone + choose an active service.
/// 2. Request a 6-digit SMS OTP sent to the customer's phone.
/// 3. Customer reads the code to staff -> staff confirms redemption.
class PhoneRedeemScreen extends ConsumerStatefulWidget {
  const PhoneRedeemScreen({super.key});

  @override
  ConsumerState<PhoneRedeemScreen> createState() => _PhoneRedeemScreenState();
}

class _PhoneRedeemScreenState extends ConsumerState<PhoneRedeemScreen> {
  final _phone = TextEditingController();
  final _otp = TextEditingController();

  List<StaffServiceItem> _services = const [];
  bool _loadingServices = true;
  String? _selectedServiceId;
  bool _otpSent = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadServices();
  }

  @override
  void dispose() {
    _phone.dispose();
    _otp.dispose();
    super.dispose();
  }

  Future<void> _loadServices() async {
    try {
      final list = await ref.read(staffRepositoryProvider).services();
      if (mounted) {
        setState(() {
          _services = list;
          _loadingServices = false;
          if (list.isNotEmpty) _selectedServiceId = list.first.id;
        });
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _loadingServices = false;
          _error = error.message;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loadingServices = false);
    }
  }

  Future<void> _sendOtp() async {
    final l10n = AppLocalizations.of(context);
    final upper = normalizeCustomerCode(_phone.text);
    final isCode = customerCodePattern.hasMatch(upper);
    final phone = normalizePhone(_phone.text);
    if (!isCode && !ethiopianPhonePattern.hasMatch(phone)) {
      setState(() => _error = l10n.phoneInvalid);
      return;
    }
    if (_selectedServiceId == null) {
      setState(() => _error = l10n.staffPhoneRedeemNoServices);
      return;
    }
    if (ref.read(onlineProvider).value != true) {
      setState(() => _error = '${l10n.staffRedeemOfflineTitle}. ${l10n.staffRedeemOfflineBody}');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await ref.read(staffRepositoryProvider).requestPhoneRedemption(
            phone: isCode ? null : phone,
            customerCode: isCode ? upper : null,
            serviceId: _selectedServiceId!,
          );
      if (mounted) {
        setState(() {
          _otpSent = true;
          _otp.clear();
        });
      }
    } on ApiException catch (error) {
      if (mounted) {
        if (error.code == 'REDEEM_WALLET_LOCKED') {
          final needed = error.details?['coinsNeeded'];
          setState(() {
            _error = needed is int
                ? l10n.staffRedeemLocked(needed)
                : l10n.redeemLockedServerGeneric;
          });
        } else {
          setState(() => _error = error.isNetworkError ? l10n.errorNetwork : error.message);
        }
      }
    } catch (_) {
      if (mounted) setState(() => _error = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirm() async {
    final l10n = AppLocalizations.of(context);
    final upper = normalizeCustomerCode(_phone.text);
    final isCode = customerCodePattern.hasMatch(upper);
    final phone = normalizePhone(_phone.text);
    final code = _otp.text.trim();
    if (code.length != 6) {
      setState(() => _error = l10n.otpCodeInvalid);
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final result = await ref.read(staffRepositoryProvider).confirmPhoneRedemption(
            phone: isCode ? null : phone,
            customerCode: isCode ? upper : null,
            serviceId: _selectedServiceId!,
            code: code,
            idempotencyKey: newIdempotencyKey(),
          );
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      ref.invalidate(staffShiftControllerProvider);
      context.pushReplacement('/staff/redemption-success', extra: result);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _error = error.isNetworkError ? l10n.errorNetwork : error.message);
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
    final online = ref.watch(onlineProvider).value ?? true;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.staffPhoneRedeemTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        children: [
          if (!online) ...[
            OfflineBanner(message: l10n.staffRedeemOfflineTitle),
            const SizedBox(height: 12),
          ],
          Text(
            l10n.staffPhoneRedeemSubtitle,
            style: TextStyle(fontSize: 13.5, color: AppColors.ink.withValues(alpha: 0.65)),
          ),
          const SizedBox(height: 18),
          TextField(
            controller: _phone,
            enabled: !_busy && !_otpSent,
            keyboardType: TextInputType.text,
            textCapitalization: TextCapitalization.characters,
            decoration: InputDecoration(
              labelText: '${l10n.phoneLabel} / ID',
              hintText: '0911234567 / HH-AA001',
              prefixIcon: const Icon(Icons.badge_outlined),
            ),
          ),
          const SizedBox(height: 16),
          if (_loadingServices)
            const Center(child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()))
          else if (_services.isEmpty)
            Text(l10n.staffPhoneRedeemNoServices)
          else
            DropdownButtonFormField<String>(
              initialValue: _selectedServiceId,
              decoration: InputDecoration(labelText: l10n.staffPhoneRedeemServiceLabel),
              items: [
                for (final svc in _services)
                  DropdownMenuItem(
                    value: svc.id,
                    child: Text('${svc.name} (${svc.priceCoins} ${l10n.commonCoins})'),
                  ),
              ],
              onChanged: _busy || _otpSent ? null : (val) => setState(() => _selectedServiceId = val),
            ),
          if (_otpSent) ...[
            const SizedBox(height: 16),
            TextField(
              controller: _otp,
              autofocus: true,
              keyboardType: TextInputType.number,
              maxLength: 6,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: InputDecoration(
                counterText: '',
                labelText: l10n.otpCodeLabel,
                hintText: l10n.otpCodeHint,
                prefixIcon: const Icon(Icons.sms_outlined),
              ),
              onSubmitted: (_) => _confirm(),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _busy ? null : () => setState(() => _otpSent = false),
                child: Text(l10n.otpChangePhone),
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 20),
          SizedBox(
            height: 56,
            child: FilledButton(
              onPressed: _busy || _loadingServices || _services.isEmpty
                  ? null
                  : _otpSent
                      ? _confirm
                      : _sendOtp,
              child: _busy
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                    )
                  : Text(_otpSent ? l10n.staffPhoneRedeemConfirm : l10n.staffPhoneRedeemSendOtp),
            ),
          ),
        ],
      ),
    );
  }
}
