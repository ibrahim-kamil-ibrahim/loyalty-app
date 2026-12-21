import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/localization/fallback_localizations.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_design.dart';
import 'core/theme/theme_mode_controller.dart';
import 'features/auth/application/locale_controller.dart';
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

    final isDark =
        themeMode == ThemeMode.dark ||
        (themeMode == ThemeMode.system &&
            WidgetsBinding.instance.platformDispatcher.platformBrightness ==
                Brightness.dark);

    return AnnotatedRegion<SystemUiOverlayStyle>(
      // Transparent system bars: the app draws edge-to-edge and paints its own
      // background behind them. AppBar screens override the status-bar fields
      // with their own region; the navigation-bar fields below win app-wide.
      value: SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: isDark ? Brightness.light : Brightness.dark,
        statusBarBrightness: isDark ? Brightness.dark : Brightness.light,
        systemNavigationBarColor: Colors.transparent,
        systemNavigationBarIconBrightness: isDark
            ? Brightness.light
            : Brightness.dark,
      ),
      child: MaterialApp.router(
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
        // Wraps the whole app: app lock overlay + foreground banner, tap routing
        // and token refresh for push notifications.
        builder: (context, child) => AppLockHost(child: PushHost(child: child)),
      ),
    );
  }
}
