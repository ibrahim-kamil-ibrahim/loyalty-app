import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/application/auth_controller.dart';
import 'package:loyalty/features/auth/data/auth_api.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/auth/presentation/login_screen.dart';
import 'package:loyalty/features/home/presentation/home_screen.dart';
import 'package:loyalty/features/profile/presentation/profile_screen.dart';
import 'package:loyalty/features/staff/domain/pending_earn.dart';
import 'package:loyalty/features/wallet/application/wallets_controller.dart';
import 'package:loyalty/features/wallet/data/wallet_repository.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeAuthController extends AuthController {
  _FakeAuthController({this.initialUser, this.failOffline = false});

  AppUser? initialUser;
  final bool failOffline;

  String? requestedPhone;
  String? verifiedPhone;
  String? verifiedCode;
  bool? verifiedAcceptedTerms;
  String? savedName;

  @override
  Future<AppUser?> build() async => initialUser;

  @override
  Future<void> requestOtp(String phone) async {
    requestedPhone = phone;
  }

  @override
  Future<AuthSession> verifyOtp({
    required String phone,
    required String code,
    required bool acceptedTerms,
    String? language,
  }) async {
    verifiedPhone = phone;
    verifiedCode = code;
    verifiedAcceptedTerms = acceptedTerms;
    final created = AppUser(
      id: 'u-1',
      phone: phone,
      role: UserRole.client,
      status: 'ACTIVE',
      language: language ?? 'EN',
      fullName: null,
    );
    state = AsyncData(created);
    return AuthSession(
      accessToken: 'fake-access',
      refreshToken: 'fake-refresh',
      user: created,
    );
  }

  @override
  Future<AppUser> updateProfile({
    String? fullName,
    String? email,
    String? bio,
    String? language,
  }) async {
    if (failOffline) {
      throw ApiException(statusCode: null, code: 'NETWORK_ERROR', message: 'Offline');
    }
    savedName = fullName;
    final updated = AppUser(
      id: initialUser?.id ?? 'u-1',
      phone: initialUser?.phone ?? '+251911223344',
      role: UserRole.client,
      status: 'ACTIVE',
      language: language ?? 'EN',
      fullName: fullName,
      email: (email != null && email.isEmpty) ? null : email,
      bio: (bio != null && bio.isEmpty) ? null : bio,
    );
    state = AsyncData(updated);
    return updated;
  }
}

class _FakeWalletsController extends WalletsController {
  @override
  Future<WalletSnapshot> build() async => const WalletSnapshot([], fromCache: false);
}

class _FailingPicker extends ImagePicker {
  @override
  Future<XFile?> pickImage({
    required ImageSource source,
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
    CameraDevice preferredCameraDevice = CameraDevice.rear,
    bool requestFullMetadata = true,
  }) async {
    throw PlatformException(code: 'photo_access_denied', message: 'Denied');
  }
}

Widget _wrap(Widget child, {required SharedPreferences prefs, required AuthController auth}) {
  return ProviderScope(
    key: UniqueKey(),
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      authControllerProvider.overrideWith(() => auth),
      walletsControllerProvider.overrideWith(_FakeWalletsController.new),
    ],
    child: MaterialApp(
      locale: const Locale('en'),
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: child,
    ),
  );
}

void main() {
  testWidgets('Phone + OTP signup sends acceptedTerms=true with no name step', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final auth = _FakeAuthController();

    await tester.pumpWidget(_wrap(const LoginScreen(), prefs: prefs, auth: auth));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).first, '0911223344');
    await tester.tap(find.text('Send verification code'));
    await tester.pumpAndSettle();

    expect(auth.requestedPhone, '+251911223344');
    expect(find.text('Verification code'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, '123456');
    await tester.tap(find.text('Verify & continue'));
    await tester.pumpAndSettle();

    expect(auth.verifiedPhone, '+251911223344');
    expect(auth.verifiedCode, '123456');
    expect(auth.verifiedAcceptedTerms, isTrue);
  });

  testWidgets('HomeScreen displays friendly greeting without null when fullName is null', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final auth = _FakeAuthController(
      initialUser: const AppUser(
        id: 'u-1',
        phone: '+251911223344',
        role: UserRole.client,
        status: 'ACTIVE',
        language: 'EN',
        fullName: null,
      ),
    );

    await tester.pumpWidget(_wrap(const HomeScreen(), prefs: prefs, auth: auth));
    await tester.pumpAndSettle();

    expect(find.textContaining('null'), findsNothing);
    expect(find.textContaining('Hello'), findsOneWidget);
  });

  testWidgets('ProfileScreen preserves typed text on offline error and shows avatar picker error', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final auth = _FakeAuthController(
      failOffline: true,
      initialUser: const AppUser(
        id: 'u-1',
        phone: '+251911223344',
        role: UserRole.client,
        status: 'ACTIVE',
        language: 'EN',
        fullName: null,
      ),
    );

    await tester.pumpWidget(
      _wrap(ProfileScreen(picker: _FailingPicker()), prefs: prefs, auth: auth),
    );
    await tester.pumpAndSettle();

    expect(find.text('Add your name so businesses can greet you.'), findsOneWidget);

    await tester.enterText(find.byType(TextField).first, 'Abebe Kebede');
    await tester.tap(find.text('Save profile'));
    await tester.pumpAndSettle();

    expect(find.text('Abebe Kebede'), findsOneWidget);
    expect(find.text('Could not reach the server. Check your connection.'), findsOneWidget);

    await tester.tap(find.text('Photo'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Choose from gallery'));
    await tester.pumpAndSettle();

    expect(find.text('Could not load the selected photo.'), findsOneWidget);
  });

  test('PendingEarn supports phone-based offline earn round-trip', () {
    final item = PendingEarn.capture(phone: '+251911223344', amountEtb: '250.00');
    final decoded = PendingEarn.fromJson(item.toJson());
    expect(decoded.phone, '+251911223344');
    expect(decoded.clientToken, isNull);
    expect(decoded.clientLabel, '+251911223344');
  });
}
