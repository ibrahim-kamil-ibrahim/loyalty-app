import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/app.dart';
import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/in_memory_token_storage.dart';

Future<void> pumpApp(
  WidgetTester tester, {
  Map<String, Object> prefsValues = const {},
}) async {
  SharedPreferences.setMockInitialValues(prefsValues);
  final prefs = await SharedPreferences.getInstance();

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        tokenStorageProvider.overrideWithValue(InMemoryTokenStorage()),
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
}
