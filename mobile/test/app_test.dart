import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/app.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/data/auth_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/fake_auth_api.dart';
import 'support/in_memory_token_storage.dart';

Future<void> pumpApp(
  WidgetTester tester, {
  Map<String, Object> prefsValues = const {},
  bool signedIn = false,
  FakeAuthApi? authApi,
}) async {
  SharedPreferences.setMockInitialValues(prefsValues);
  final prefs = await SharedPreferences.getInstance();

  final tokens = InMemoryTokenStorage();
  if (signedIn) {
    await tokens.write(access: 'access-token', refresh: 'refresh-token');
  }

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        tokenStorageProvider.overrideWithValue(tokens),
        if (authApi != null) authApiProvider.overrideWithValue(authApi),
      ],
      child: const LoyaltyApp(),
    ),
  );
}

void main() {
  testWidgets('first launch shows the language picker', (tester) async {
    await pumpApp(tester);
    await tester.pumpAndSettle();

    expect(find.text('Choose your language'), findsOneWidget);
    expect(find.text('English'), findsWidgets);
    expect(find.text('አማርኛ'), findsOneWidget);
    expect(find.text('Afaan Oromoo'), findsOneWidget);
  });

  testWidgets('choosing Afaan Oromoo translates the next screen', (tester) async {
    await pumpApp(tester);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Afaan Oromoo'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();

    expect(find.text('Utuu hin jalqabnu dura'), findsOneWidget);
  });

  testWidgets('consent is required before the phone login', (tester) async {
    await pumpApp(tester, prefsValues: {'app.locale': 'en'});
    await tester.pumpAndSettle();

    expect(find.text('Before we start'), findsOneWidget);

    final button = find.widgetWithText(FilledButton, 'Agree and continue');
    expect(tester.widget<FilledButton>(button).onPressed, isNull);

    await tester.tap(find.byType(Checkbox).first);
    await tester.tap(find.byType(Checkbox).last);
    await tester.pumpAndSettle();

    await tester.tap(button);
    await tester.pumpAndSettle();

    expect(find.text('Welcome to Loyalty Coin'), findsOneWidget);
  });

  testWidgets('a saved language and consent go straight to the phone login', (tester) async {
    await pumpApp(
      tester,
      prefsValues: {'app.locale': 'en', 'consent.accepted': true},
    );
    await tester.pumpAndSettle();

    expect(find.text('Welcome to Loyalty Coin'), findsOneWidget);
    expect(find.text('Choose your language'), findsNothing);
  });

  testWidgets('an invalid phone number shows a validation message', (tester) async {
    await pumpApp(
      tester,
      prefsValues: {'app.locale': 'en', 'consent.accepted': true},
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).first, '12345');
    await tester.tap(find.text('Sign in'));
    await tester.pump();

    expect(
      find.text('Use a valid Ethiopian number, e.g. +251911123456.'),
      findsOneWidget,
    );
  });

  testWidgets('signup validates the phone before creating the account', (tester) async {
    await pumpApp(
      tester,
      prefsValues: {'app.locale': 'en', 'consent.accepted': true},
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();

    expect(find.text('Create your account'), findsOneWidget);

    await tester.enterText(find.byType(TextField).at(0), 'Selam Tesfaye');
    await tester.enterText(find.byType(TextField).at(1), '12345');

    final button = find.widgetWithText(FilledButton, 'Create account');
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pump();

    expect(
      find.text('Use a valid Ethiopian number, e.g. +251911123456.'),
      findsOneWidget,
    );
  });

  testWidgets('signup rejects mismatched passwords', (tester) async {
    await pumpApp(
      tester,
      prefsValues: {'app.locale': 'en', 'consent.accepted': true},
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).at(0), 'Selam Tesfaye');
    await tester.enterText(find.byType(TextField).at(1), '0911123456');
    // Field 2 is the optional email — left blank on purpose.
    await tester.enterText(find.byType(TextField).at(3), '123456');
    await tester.enterText(find.byType(TextField).at(4), '654321');

    final button = find.widgetWithText(FilledButton, 'Create account');
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pump();

    expect(find.text('The passwords do not match.'), findsOneWidget);
  });

  testWidgets('signup rejects a malformed email but allows a blank one', (tester) async {
    await pumpApp(
      tester,
      prefsValues: {'app.locale': 'en', 'consent.accepted': true},
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).at(0), 'Selam Tesfaye');
    await tester.enterText(find.byType(TextField).at(1), '0911123456');
    await tester.enterText(find.byType(TextField).at(2), 'not-an-email');

    final button = find.widgetWithText(FilledButton, 'Create account');
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pump();

    expect(find.text('Enter a valid email address.'), findsOneWidget);

    // Blank email is fine: validation moves on to the password.
    await tester.enterText(find.byType(TextField).at(2), '');
    await tester.tap(button);
    await tester.pump();

    expect(find.text('Use exactly 6 digits.'), findsOneWidget);
  });

  group('profile delete account', () {
    Finder dialogField() => find.descendant(
          of: find.byType(AlertDialog),
          matching: find.byType(TextField),
        );

    Future<void> openProfile(WidgetTester tester) async {
      await tester.tap(
        find.descendant(
          of: find.byType(NavigationBar),
          matching: find.text('Profile'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Sign out'), findsOneWidget);
    }

    // The delete tile sits below the fold on the default 800x600 test view.
    Future<void> openDeleteDialog(WidgetTester tester) async {
      final tile = find.text('Delete account');
      await tester.ensureVisible(tile);
      await tester.pumpAndSettle();
      await tester.tap(tile);
      await tester.pumpAndSettle();
    }

    testWidgets('shows a warning dialog explaining what is kept', (tester) async {
      await pumpApp(
        tester,
        prefsValues: {'app.locale': 'en', 'consent.accepted': true},
        signedIn: true,
        authApi: FakeAuthApi(),
      );
      await tester.pumpAndSettle();

      await openProfile(tester);
      expect(find.text('Delete account'), findsOneWidget);

      await openDeleteDialog(tester);

      expect(find.text('Delete your account?'), findsOneWidget);
      expect(find.textContaining('personal data will be erased'), findsOneWidget);
      expect(find.textContaining('every session signed out'), findsOneWidget);
      expect(find.textContaining('pseudonymous records'), findsOneWidget);

      await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
      await tester.pumpAndSettle();

      // Cancelling changes nothing: still signed in, no call made.
      expect(find.text('Delete your account?'), findsNothing);
      expect(find.text('Sign out'), findsOneWidget);
    });

    testWidgets('requires the password, then deletes and returns to sign-in', (tester) async {
      final api = FakeAuthApi();
      await pumpApp(
        tester,
        prefsValues: {'app.locale': 'en', 'consent.accepted': true},
        signedIn: true,
        authApi: api,
      );
      await tester.pumpAndSettle();

      await openProfile(tester);
      await openDeleteDialog(tester);

      // Blank password: inline validation, nothing is sent.
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pump();
      expect(find.text('Enter your password to confirm.'), findsOneWidget);
      expect(api.deletePasswords, isEmpty);

      await tester.enterText(dialogField(), '123456');
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pumpAndSettle();

      expect(api.deletePasswords, ['123456']);
      // Session cleared -> the router returns to sign-in.
      expect(find.text('Welcome to Loyalty Coin'), findsOneWidget);
      expect(find.text('Sign out'), findsNothing);
    });

    testWidgets('a failed delete keeps the session and shows the reason', (tester) async {
      final api = FakeAuthApi()
        ..deleteError = ApiException(
          statusCode: 401,
          code: 'INVALID_CREDENTIALS',
          message: 'Password is required to delete this account.',
        );
      await pumpApp(
        tester,
        prefsValues: {'app.locale': 'en', 'consent.accepted': true},
        signedIn: true,
        authApi: api,
      );
      await tester.pumpAndSettle();

      await openProfile(tester);
      await openDeleteDialog(tester);

      await tester.enterText(dialogField(), 'wrong-password');
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pumpAndSettle();

      expect(find.text('Password is required to delete this account.'), findsOneWidget);
      // The dialog stayed open and the session is untouched.
      expect(find.text('Delete your account?'), findsOneWidget);
      expect(find.text('Sign out'), findsOneWidget);
      expect(api.deletePasswords, isEmpty);

      // Close the dialog so the tree is torn down cleanly.
      await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
      await tester.pumpAndSettle();
      expect(find.text('Delete your account?'), findsNothing);
    });
  });
}
