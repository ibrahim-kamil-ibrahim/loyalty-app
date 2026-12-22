import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/application/locale_controller.dart';
import '../../features/auth/domain/app_user.dart';
import '../../features/auth/presentation/language_screen.dart';
import '../../features/auth/presentation/login_screen.dart';
import '../../features/auth/presentation/splash_screen.dart';
import '../../features/consent/application/consent_controller.dart';
import '../../features/consent/presentation/consent_screen.dart';
import '../../features/consent/presentation/policy_screen.dart';
import '../../features/discover/domain/business.dart';
import '../../features/discover/presentation/business_detail_screen.dart';
import '../../features/discover/presentation/discover_screen.dart';
import '../../features/history/presentation/history_screen.dart';
import '../../features/home/presentation/home_shell.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../features/notifications/presentation/notifications_screen.dart';
import '../../features/profile/presentation/profile_screen.dart';
import '../../features/qr/presentation/qr_screen.dart';
import '../../features/wallet/presentation/transfer_screen.dart';
import '../../features/wallet/presentation/wallet_screen.dart';
import '../../features/redeem/presentation/redeem_flow_screen.dart';
import '../../features/staff/domain/staff_models.dart';
import '../../features/staff/presentation/client_scan_screen.dart';
import '../../features/staff/presentation/earn_success_screen.dart';
import '../../features/staff/presentation/enter_amount_screen.dart';
import '../../features/staff/presentation/phone_redeem_screen.dart';
import '../../features/staff/presentation/redemption_confirm_screen.dart';
import '../../features/staff/presentation/redemption_success_screen.dart';
import '../../features/staff/presentation/shift_history_screen.dart';
import '../../features/staff/presentation/staff_home_screen.dart';
import '../../features/staff/presentation/verify_redemption_screen.dart';

/// Single app router.
///
/// Redirect rules encode the startup funnel once:
/// splash (session restoring) -> language (first run) -> login -> role shell.
/// The role comes from the backend (`/me`), never from the UI.
final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.onDispose(refresh.dispose);

  ref.listen(authControllerProvider, (_, _) => refresh.value++);
  ref.listen(localeControllerProvider, (_, _) => refresh.value++);

  return GoRouter(
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final locale = ref.read(localeControllerProvider);
      final consented = ref.read(consentControllerProvider);
      final user = auth.value;
      final location = state.matchedLocation;

      if (auth.isLoading) return location == '/splash' ? null : '/splash';

      if (locale == null) return location == '/language' ? null : '/language';

      // Consent comes before any sign-in (and the policy pages stay readable).
      if (!consented) {
        return location == '/consent' || location.startsWith('/policy') ? null : '/consent';
      }

      if (location == '/consent') {
        if (user == null) return '/login';
        return user.role == UserRole.staff ? '/staff' : '/home';
      }

      if (location == '/splash' || location == '/language') {
        if (user == null) return '/login';
        return user.role == UserRole.staff ? '/staff' : '/home';
      }

      if (user == null) {
        if (location == '/login' || location.startsWith('/policy')) {
          return null;
        }
        return '/login';
      }

      if (user.role == UserRole.staff) return location.startsWith('/staff') ? null : '/staff';

      // A client never sees staff mode or the login screen.
      if (location == '/login' || location.startsWith('/staff')) {
        return '/home';
      }
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (context, state) => const SplashScreen()),
      GoRoute(path: '/language', builder: (context, state) => const LanguageScreen()),
      GoRoute(path: '/consent', builder: (context, state) => const ConsentScreen()),
      GoRoute(
        path: '/policy/:doc',
        builder: (context, state) => PolicyScreen(doc: state.pathParameters['doc'] ?? 'terms'),
      ),
      GoRoute(path: '/login', builder: (context, state) => const LoginScreen()),
      GoRoute(path: '/staff', builder: (context, state) => const StaffHomeScreen()),
      GoRoute(path: '/staff/scan', builder: (context, state) => const ClientScanScreen()),
      GoRoute(
        path: '/staff/amount',
        builder: (context, state) {
          final extra = state.extra;
          if (extra is EarnTarget) {
            return EnterAmountScreen(
              clientToken: extra.clientToken,
              phone: extra.phone,
              customerCode: extra.customerCode,
            );
          }
          if (extra is String) {
            return EnterAmountScreen(clientToken: extra);
          }
          return const StaffHomeScreen();
        },
      ),
      GoRoute(path: '/staff/phone-redeem', builder: (context, state) => const PhoneRedeemScreen()),
      GoRoute(
        path: '/staff/success',
        builder: (context, state) => EarnSuccessScreen(
          outcome: state.extra is EarnOutcome ? state.extra! as EarnOutcome : null,
        ),
      ),
      GoRoute(path: '/staff/verify', builder: (context, state) => const VerifyRedemptionScreen()),
      GoRoute(
        path: '/staff/redemption/:code',
        builder: (context, state) =>
            RedemptionConfirmScreen(code: state.pathParameters['code']!),
      ),
      GoRoute(
        path: '/staff/redemption-success',
        builder: (context, state) => RedemptionSuccessScreen(
          result: state.extra is RedemptionResult ? state.extra! as RedemptionResult : null,
        ),
      ),
      GoRoute(path: '/staff/history', builder: (context, state) => const ShiftHistoryScreen()),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) => HomeShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [GoRoute(path: '/home', builder: (context, state) => const HomeScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/discover', builder: (context, state) => const DiscoverScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/wallet', builder: (context, state) => const WalletScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/history', builder: (context, state) => const HistoryScreen())],
          ),
          StatefulShellBranch(
            routes: [GoRoute(path: '/profile', builder: (context, state) => const ProfileScreen())],
          ),
        ],
      ),
      GoRoute(
        path: '/notifications',
        builder: (context, state) => const NotificationsScreen(),
      ),
      GoRoute(
        path: '/transfer',
        builder: (context, state) => TransferScreen(
          initialBusinessId: state.extra is String ? state.extra! as String : null,
        ),
      ),
      GoRoute(
        path: '/business/:businessId',
        builder: (context, state) => BusinessDetailScreen(
          businessId: state.pathParameters['businessId']!,
          business: state.extra is Business ? state.extra as Business : null,
        ),
      ),
      GoRoute(path: '/qr', builder: (context, state) => const QrScreen()),
      GoRoute(
        path: '/redeem',
        builder: (context, state) => RedeemFlowScreen(
          service: state.extra is Service ? state.extra as Service : null,
        ),
      ),
    ],
  );
});
