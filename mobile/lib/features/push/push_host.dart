import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/router/app_router.dart';
import '../../../core/session/session_manager.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../auth/application/locale_controller.dart';
import 'data/push_api.dart';
import 'push_service.dart';

/// Latest notification received while the app is in the foreground, or null
/// when none / dismissed. The system tray never shows foreground messages, so
/// [PushBanner] displays these in-app instead.
class ForegroundPushNotifier extends Notifier<RemoteMessage?> {
  Timer? _timer;

  @override
  RemoteMessage? build() {
    ref.onDispose(() => _timer?.cancel());
    return null;
  }

  void show(RemoteMessage message) {
    _timer?.cancel();
    state = message;
    // Auto-dismiss so a forgotten banner never covers the UI.
    _timer = Timer(const Duration(seconds: 6), () {
      _timer = null;
      state = null;
    });
  }

  void dismiss() {
    _timer?.cancel();
    _timer = null;
    state = null;
  }
}

final foregroundPushProvider =
    NotifierProvider<ForegroundPushNotifier, RemoteMessage?>(ForegroundPushNotifier.new);

/// Wires FCM message handling for every app state:
///
///  * **foreground**  → in-app banner ([PushBanner]);
///  * **background** → the system tray shows the message (FCM default) and a
///    tap opens `/notifications` via [MessagingFacade.onMessageOpenedApp];
///  * **terminated**  → a cold-start tap opens `/notifications` via
///    [MessagingFacade.getInitialMessage].
///
/// It also keeps the registration token fresh across FCM rotations. Mounted
/// once by `MaterialApp.router(builder: ...)` in `app.dart`. All subscriptions
/// are skipped (and never crash) when push is not configured.
class PushHost extends ConsumerStatefulWidget {
  const PushHost({super.key, required this.child});

  final Widget? child;

  @override
  ConsumerState<PushHost> createState() => _PushHostState();
}

class _PushHostState extends ConsumerState<PushHost> {
  final List<StreamSubscription<Object?>> _subscriptions = [];
  String? _channelLocale;

  @override
  void initState() {
    super.initState();
    _wire();
    _ensureChannel();
  }

  @override
  void dispose() {
    for (final subscription in _subscriptions) {
      subscription.cancel();
    }
    super.dispose();
  }

  void _wire() {
    final facade = ref.read(messagingFacadeProvider);
    if (facade == null) return;

    try {
      _subscriptions.add(facade.onMessage.listen((message) {
        if (!mounted) return;
        ref.read(foregroundPushProvider.notifier).show(message);
      }));

      _subscriptions.add(facade.onMessageOpenedApp.listen((_) => _openNotifications()));

      // FCM rotates tokens (app data restore, security refresh): keep the
      // server copy in sync, but only while a session exists — otherwise the
      // call would just bounce off the auth guard.
      _subscriptions.add(facade.onTokenRefresh.listen((token) {
        if (!ref.read(sessionManagerProvider).hasSession) return;
        ref.read(pushApiProvider).register(token, PushService.platform).ignore();
      }));

      // Terminated state: the app was cold-started from a notification tap.
      facade.getInitialMessage().then((message) {
        if (message != null) _openNotifications();
      }).ignore();
    } catch (_) {
      // Push is optional: a missing Firebase app must not break startup.
    }
  }

  void _openNotifications() {
    if (!mounted) return;
    // The router's redirect falls back on its own when there is no session.
    ref.read(routerProvider).push('/notifications');
  }

  Future<void> _ensureChannel() async {
    final facade = ref.read(messagingFacadeProvider);
    if (facade == null) return;

    try {
      final platformLocale = WidgetsBinding.instance.platformDispatcher.locale;
      final localeCode =
          ref.read(localeControllerProvider)?.languageCode ?? platformLocale.languageCode;
      if (localeCode == _channelLocale) return;

      // `lookupAppLocalizations` throws for unsupported locales (e.g. a device
      // set to French): resolve against the locales the app ships first.
      final supported = AppLocalizations.supportedLocales;
      final locale = supported.firstWhere(
        (candidate) => candidate.languageCode == localeCode,
        orElse: () => supported.first,
      );

      final l10n = await AppLocalizations.delegate.load(locale);
      await facade.createNotificationChannel(id: PushService.channelId, name: l10n.notificationsTitle);
      _channelLocale = localeCode;
    } catch (_) {
      // The channel only affects presentation; never block startup.
    }
  }

  @override
  Widget build(BuildContext context) {
    // Watching the locale re-runs this build when the user switches language,
    // so the Android channel name follows the app language.
    ref.watch(localeControllerProvider);
    _ensureChannel();

    return Stack(
      children: [
        // Positioned.fill keeps the navigator's constraints identical to an
        // unwrapped tree (the banner must not resize the app).
        Positioned.fill(child: widget.child ?? const SizedBox.shrink()),
        const PushBanner(),
      ],
    );
  }
}

/// In-app banner for foreground notifications. Tapping it opens the
/// notification list and dismisses the banner; otherwise it auto-dismisses.
class PushBanner extends ConsumerWidget {
  const PushBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final message = ref.watch(foregroundPushProvider);
    final title = message?.notification?.title;
    final body = message?.notification?.body;
    final visible = title != null || body != null;

    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 200),
      child: KeyedSubtree(
        key: ValueKey(message),
        child: visible
            ? _BannerCard(title: title, body: body, message: message!)
            : const SizedBox.shrink(),
      ),
    );
  }
}

class _BannerCard extends ConsumerWidget {
  const _BannerCard({required this.title, required this.body, required this.message});

  final String? title;
  final String? body;
  final RemoteMessage message;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final top = MediaQuery.paddingOf(context).top;

    return Padding(
      padding: EdgeInsets.fromLTRB(12, top + 8, 12, 0),
      child: SizedBox(
        width: double.infinity,
        child: Material(
          color: theme.colorScheme.surfaceContainerHighest,
          elevation: 4,
          borderRadius: BorderRadius.circular(16),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () {
              ref.read(foregroundPushProvider.notifier).dismiss();
              ref.read(routerProvider).push('/notifications');
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (title != null)
                    Text(
                      title!,
                      style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w600),
                    ),
                  if (title != null && body != null) const SizedBox(height: 4),
                  if (body != null) Text(body!, style: theme.textTheme.bodyMedium),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
