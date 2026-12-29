import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/app_messenger.dart';
import 'core/localization/fallback_localizations.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_design.dart';
import 'core/theme/theme_mode_controller.dart';
import 'features/auth/application/locale_controller.dart';
import 'features/owner/presentation/share_intake_host.dart';
import 'features/push/push_host.dart';
import 'features/security/app_lock_host.dart';
import 'l10n/generated/app_localizations.dart';

class LoyaltyApp extends ConsumerWidget {
  const LoyaltyApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    final locale = ref.watch(localeControllerProvider);
    final themeMode = ref.watch(themeModeControllerProvider);

    return MaterialApp.router(
      onGenerateTitle: (context) => AppLocalizations.of(context).appTitle,
      debugShowCheckedModeBanner: false,
      theme: buildAppLightTheme(),
      darkTheme: buildAppDarkTheme(),
      themeMode: themeMode,
      locale: locale,
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        FallbackMaterialLocalizationsDelegate(),
        FallbackWidgetsLocalizationsDelegate(),
        FallbackCupertinoLocalizationsDelegate(),
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      routerConfig: router,
      scaffoldMessengerKey: rootScaffoldMessengerKey,
      // Wraps the whole app: shared-intake gate + app lock overlay + foreground banner, tap routing
      // and token refresh for push notifications. The AnnotatedRegion here
      // reads the resolved brightness so system-bar icons follow light/dark
      // and live system-theme changes.
      builder: (context, child) {
        final isDark = Theme.of(context).brightness == Brightness.dark;
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: SystemUiOverlayStyle(
            statusBarColor: Colors.transparent,
            statusBarIconBrightness: isDark
                ? Brightness.light
                : Brightness.dark,
            statusBarBrightness: isDark
                ? Brightness.dark
                : Brightness.light,
            systemNavigationBarColor: Colors.transparent,
            systemNavigationBarIconBrightness: isDark
                ? Brightness.light
                : Brightness.dark,
          ),
          child: ShareIntakeHost(
            child: AppLockHost(child: PushHost(child: child ?? const SizedBox.shrink())),
          ),
        );
      },
    );
  }
}
