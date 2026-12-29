import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/app_messenger.dart';
import '../../../core/router/app_router.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/app_user.dart';
import '../../security/app_lock_controller.dart';
import '../../staff/application/staff_controllers.dart';
import '../application/owner_business_controller.dart';
import '../application/scan_prefill_controller.dart';
import '../data/share_bridge.dart';
import '../domain/payment_shared_input.dart';

/// Receives Android share payloads, applies role/app-lock/business gates, and
/// hands supported content to PaymentScanScreen as editable prefill only.
class ShareIntakeHost extends ConsumerStatefulWidget {
  const ShareIntakeHost({super.key, required this.child});

  final Widget? child;

  @override
  ConsumerState<ShareIntakeHost> createState() => _ShareIntakeHostState();
}

class _ShareIntakeHostState extends ConsumerState<ShareIntakeHost>
    with WidgetsBindingObserver {
  late final ShareBridge _bridge;
  StreamSubscription<SharePayload>? _subscription;
  final Set<String> _handledShareIds = <String>{};
  SharePayload? _pending;
  bool _handingOff = false;

  AsyncValue<AppUser?>? _auth;
  AppLockState? _lock;
  OwnedBusinessRef? _ownerBusiness;
  AsyncValue<dynamic>? _staffShift;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _bridge = ref.read(shareBridgeProvider);
    _subscription = _bridge.shares.listen(_ingest);
    WidgetsBinding.instance.addPostFrameCallback((_) => _pullPending());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _subscription?.cancel();
    final pending = _pending;
    _pending = null;
    if (pending?.path != null) {
      _deleteFile(pending!.path!);
    }
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _pullPending();
      _maybeProcess();
    }
  }

  Future<void> _pullPending() async {
    await _bridge.setListenerReady();
    final payload = await _bridge.getPendingShare();
    if (payload != null) {
      await _ingest(payload);
    }
  }

  Future<void> _ingest(SharePayload payload) async {
    if (_handledShareIds.contains(payload.shareId)) return;
    _handledShareIds.add(payload.shareId);
    if (_handledShareIds.length > 50) {
      _handledShareIds.remove(_handledShareIds.first);
    }
    await _bridge.consumeShare(payload.shareId);
    if (!mounted) {
      _deleteFile(payload.path);
      return;
    }
    final l10n = AppLocalizations.of(context);
    if (payload.errorCode != null) {
      _deleteFile(payload.path);
      _message(_shareErrorText(l10n, payload.errorCode!));
      return;
    }
    if (payload.kind == 'text') {
      final text = payload.text ?? '';
      if (text.trim().isEmpty) {
        _message(l10n.sharePasteEmpty);
        return;
      }
      if (text.length > maxSharedPaymentTextLength) {
        _message(l10n.shareTextTooLong);
        return;
      }
    } else if (payload.kind == 'image') {
      final path = payload.path;
      if (path == null || path.isEmpty) {
        _message(l10n.shareImageInvalid);
        return;
      }
      final size = payload.byteSize ?? _fileSize(path);
      if (size > maxSharedPaymentImageBytes || (size == 0 && !File(path).existsSync())) {
        _deleteFile(path);
        _message(size > maxSharedPaymentImageBytes
            ? l10n.shareImageTooLarge
            : l10n.shareImageInvalid);
        return;
      }
    } else {
      _message(l10n.shareUnsupportedContent);
      return;
    }

    final existing = _pending;
    if (existing != null) {
      _deleteFile(existing.path);
      _message(l10n.shareReplaced);
    }
    _pending = payload;
    _maybeProcess();
  }

  void _maybeProcess() {
    if (!mounted || _handingOff) return;
    final pending = _pending;
    if (pending == null) return;
    final auth = _auth;
    if (auth == null || auth.isLoading) return;
    final l10n = AppLocalizations.of(context);
    final user = auth.value;
    if (user == null) {
      _discardAndNotify(l10n.shareLoggedOut);
      return;
    }
    if (user.role != UserRole.owner && user.role != UserRole.staff) {
      _discardAndNotify(l10n.shareRoleNotAllowed);
      return;
    }
    final lock = _lock;
    if (lock == null || !lock.initialized || lock.locked) {
      // Respect app lock: keep pending in memory only until unlocked.
      return;
    }

    if (user.role == UserRole.owner) {
      if (_ownerBusiness == null) {
        _discardAndNotify(l10n.shareNoActiveBusiness);
        return;
      }
    } else {
      final shift = _staffShift;
      if (shift == null || shift.isLoading) return;
      if (shift.hasError || shift.value == null) {
        _discardAndNotify(l10n.shareNoActiveBusiness);
        return;
      }
    }

    _handingOff = true;
    _pending = null;
    final router = ref.read(routerProvider);
    ref.read(pendingScanRequestProvider.notifier).set(
          PendingScanRequest(
            id: pending.shareId,
            kind: pending.kind,
            source: 'SHARE',
            text: pending.text,
            imagePath: pending.path,
          ),
        );
    final target =
        user.role == UserRole.owner ? '/owner/scan-payment' : '/staff/scan-payment';
    if (router.state.uri.path != target) {
      router.push(target);
    }
    _handingOff = false;
  }

  void _discardAndNotify(String message) {
    final pending = _pending;
    _pending = null;
    _deleteFile(pending?.path);
    _message(message);
  }

  void _message(String message) {
    if (mounted) showRootSnack(message, error: true);
  }

  int _fileSize(String path) {
    try {
      final file = File(path);
      return file.existsSync() ? file.lengthSync() : 0;
    } catch (_) {
      return 0;
    }
  }

  void _deleteFile(String? path) {
    if (path == null || path.isEmpty) return;
    try {
      final file = File(path);
      if (file.existsSync()) {
        file.deleteSync();
      }
    } catch (_) {
      // Best-effort temp cleanup.
    }
  }

  String _shareErrorText(AppLocalizations l10n, String code) => switch (code) {
        'TEXT_TOO_LONG' => l10n.shareTextTooLong,
        'IMAGE_TOO_LARGE' => l10n.shareImageTooLarge,
        'INVALID_IMAGE' || 'INVALID_MIME' => l10n.shareImageInvalid,
        'MULTI_ITEM_NOT_SUPPORTED' => l10n.shareMultiItemNotSupported,
        _ => l10n.shareUnsupportedContent,
      };

  @override
  Widget build(BuildContext context) {
    _auth = ref.watch(authControllerProvider);
    _lock = ref.watch(appLockControllerProvider);
    _ownerBusiness = ref.watch(activeOwnerBusinessProvider);
    _staffShift = ref.watch(staffShiftControllerProvider);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _maybeProcess();
    });
    return widget.child ?? const SizedBox.shrink();
  }
}
