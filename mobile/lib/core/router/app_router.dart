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
import '../../features/owner/domain/owner_models.dart';
import '../../features/owner/presentation/owner_business_profile_screen.dart';
import '../../features/owner/presentation/owner_campaigns_screen.dart';
import '../../features/owner/presentation/owner_cards_screen.dart';
import '../../features/owner/presentation/owner_coin_rules_screen.dart';
import '../../features/owner/presentation/owner_customer_detail_screen.dart';
import '../../features/owner/presentation/owner_customers_screen.dart';
import '../../features/owner/presentation/owner_dashboard_screen.dart';
import '../../features/owner/presentation/owner_fs_orders_screen.dart';
import '../../features/owner/presentation/owner_login_screen.dart';
import '../../features/owner/presentation/owner_more_screen.dart';
import '../../features/owner/presentation/owner_notifications_screen.dart';
import '../../features/owner/presentation/owner_payment_detail_screen.dart';
import '../../features/owner/presentation/owner_payment_evidence_screen.dart';
import '../../features/owner/presentation/owner_payment_inbox_screen.dart';
import '../../features/owner/presentation/owner_payment_management_screen.dart';
import '../../features/owner/presentation/owner_payment_settings_screen.dart';
import '../../features/owner/presentation/owner_receiving_accounts_screen.dart';
import '../../features/owner/presentation/owner_reports_screen.dart';
import '../../features/owner/presentation/owner_services_screen.dart';
import '../../features/owner/presentation/owner_settings_screen.dart';
import '../../features/owner/presentation/owner_shell.dart';
import '../../features/owner/presentation/owner_staff_screen.dart';
import '../../features/owner/presentation/owner_subscription_screen.dart';
import '../../features/owner/presentation/owner_income_expense_screen.dart';
import '../../features/owner/presentation/owner_transactions_screen.dart';
import '../../features/owner/presentation/payment_scan_screen.dart';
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

      // Only the initial restore owns the splash screen. Sign-in requests are
      // submitted from the login screens and must keep those screens mounted
      // so validation/API errors stay visible on the form.
      if (auth.isLoading) {
        if (location == '/splash' ||
            location == '/login' ||
            location == '/owner/login') {
          return null;
        }
        return '/splash';
      }

      if (locale == null) return location == '/language' ? null : '/language';

      // Consent comes before any sign-in (and the policy pages stay readable).
      if (!consented) {
        return location == '/consent' || location.startsWith('/policy') ? null : '/consent';
      }

      String homeFor(UserRole role) => switch (role) {
            UserRole.staff => '/staff',
            UserRole.owner => '/owner/home',
            _ => '/home',
          };

      if (location == '/consent') {
        if (user == null) return '/login';
        return homeFor(user.role);
      }

      if (location == '/splash' || location == '/language') {
        if (user == null) return '/login';
        return homeFor(user.role);
      }

      if (user == null) {
        if (location == '/login' ||
            location == '/owner/login' ||
            location.startsWith('/policy')) {
          return null;
        }
        return '/login';
      }

      // Owner mobile app: separate shell and screens under /owner/*.
      if (user.role == UserRole.owner) {
        if (location.startsWith('/owner') && location != '/owner/login') return null;
        return '/owner/home';
      }
      if (location == '/owner/login' || location.startsWith('/owner/')) {
        return homeFor(user.role);
      }

      if (user.role == UserRole.staff) return location.startsWith('/staff') ? null : '/staff';

      // A client never sees staff/owner mode or the login screen.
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
      GoRoute(path: '/owner/login', builder: (context, state) => const OwnerLoginScreen()),
      GoRoute(path: '/staff', builder: (context, state) => const StaffHomeScreen()),
      GoRoute(path: '/staff/scan', builder: (context, state) => const ClientScanScreen()),
      GoRoute(
        path: '/staff/scan-payment',
        builder: (context, state) => const PaymentScanScreen(isOwner: false),
      ),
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
      // ---------------------------------------------------------------------
      // WAFA Owner mobile app
      // ---------------------------------------------------------------------
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            OwnerShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/owner/home',
                builder: (context, state) => const OwnerDashboardScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/owner/payments',
                builder: (context, state) => const OwnerPaymentInboxScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/owner/customers',
                builder: (context, state) => const OwnerCustomersScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/owner/reports',
                builder: (context, state) => const OwnerReportsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/owner/more',
                builder: (context, state) => const OwnerMoreScreen(),
              ),
            ],
          ),
        ],
      ),
      GoRoute(
        path: '/owner/payments/:paymentId',
        builder: (context, state) => OwnerPaymentDetailScreen(
          paymentId: state.pathParameters['paymentId']!,
        ),
      ),
      GoRoute(
        path: '/owner/scan-payment',
        builder: (context, state) => const PaymentScanScreen(isOwner: true),
      ),
      GoRoute(
        path: '/owner/payment-management',
        builder: (context, state) => const OwnerPaymentManagementScreen(),
      ),
      GoRoute(
        path: '/owner/payment-evidence',
        builder: (context, state) => const OwnerPaymentEvidenceScreen(),
      ),
      GoRoute(
        path: '/owner/receiving-accounts',
        builder: (context, state) => OwnerReceivingAccountsScreen(
          initialProviderId: state.uri.queryParameters['provider'],
        ),
      ),
      GoRoute(
        path: '/owner/payment-settings',
        builder: (context, state) => const OwnerPaymentSettingsScreen(),
      ),
      GoRoute(
        path: '/owner/fs-orders',
        builder: (context, state) => const OwnerFsOrdersScreen(),
      ),
      GoRoute(
        path: '/owner/customers/:customerId',
        builder: (context, state) => OwnerCustomerDetailScreen(
          customerId: state.pathParameters['customerId']!,
          initial: state.extra is OwnerCustomer ? state.extra as OwnerCustomer : null,
        ),
      ),
      GoRoute(path: '/owner/staff', builder: (context, state) => const OwnerStaffScreen()),
      GoRoute(
        path: '/owner/coin-rules',
        builder: (context, state) => const OwnerCoinRulesScreen(),
      ),
      GoRoute(
        path: '/owner/services',
        builder: (context, state) => const OwnerServicesScreen(),
      ),
      GoRoute(
        path: '/owner/campaigns',
        builder: (context, state) => const OwnerCampaignsScreen(),
      ),
      GoRoute(path: '/owner/cards', builder: (context, state) => const OwnerCardsScreen()),
      GoRoute(
        path: '/owner/transactions',
        builder: (context, state) => const OwnerTransactionsScreen(),
      ),
      GoRoute(
        path: '/owner/income-expense',
        builder: (context, state) => const OwnerIncomeExpenseScreen(),
      ),
      GoRoute(
        path: '/owner/business-profile',
        builder: (context, state) => const OwnerBusinessProfileScreen(),
      ),
      GoRoute(
        path: '/owner/subscription',
        builder: (context, state) => const OwnerSubscriptionScreen(),
      ),
      GoRoute(
        path: '/owner/notifications',
        builder: (context, state) => const OwnerNotificationsScreen(),
      ),
      GoRoute(
        path: '/owner/settings',
        builder: (context, state) => const OwnerSettingsScreen(),
      ),
    ],
  );
});
